/**
 * The PROVIDER CONTRACT (FP1-1, spec §3.1) — what a generation-provider plugin
 * implements so the kit can drive it. The FlowTransport seam promoted: instead
 * of one opaque promise per job, a provider exposes submit → poll → download
 * (+ optional cancel) and the KIT owns the poll loop (`pollUntilDone`), the
 * RunRecords, the AbortControllers and every media-plane write. A provider
 * never touches the canvas, the queue, or storage — it talks to its wire.
 *
 * `models.json` is the declarative catalog: zod-validated at plugin load, and
 * a bad entry is a terminal error NAMING THE FIELD, never a crash. Model ids
 * are APP ids (they enter the Phase-12 runKey fingerprint — renaming one
 * silently orphans stored duplicate-hints, so they are stable by contract);
 * `wireId` is what actually goes on the wire, and `testModeWireId` is the
 * cheap stand-in when the provider's test mode is on.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import type { ProviderMediaRef } from "../../types";
import { GenApiError, cancelledError, type GenBatchOutcome, type GenBatchRequest, type GenImageResult, type GenRef, type GenTransport, type GenVideoResult, type TransportCtx } from "./transport";
import { abortableSleep, throwIfAborted } from "./abortable";

/* ------------------------------ the catalog ------------------------------ */

export const ModelCapabilitiesSchema = z
  .strictObject({
    aspects: z.array(z.string()).min(1).describe('aspect ratios this model accepts, e.g. "9:16"'),
    durations: z.array(z.number()).optional().describe("legal clip lengths in seconds (video models)"),
    frames: z
      .strictObject({
        first: z.boolean().describe("accepts a first-frame image"),
        last: z.boolean().describe("accepts a last-frame image"),
      })
      .describe("which frame slots exist"),
    refs: z
      .strictObject({
        image: z.boolean().describe("accepts image references"),
        video: z.boolean().describe("accepts video references"),
        max: z.number().int().min(0).describe("how many references at most"),
      })
      .describe("what the reference input accepts"),
    maxBatch: z.number().int().min(1).describe("largest batch one run may request"),
  })
  .describe("what a model can do — ports and controls derive from this");
export type ModelCapabilities = z.infer<typeof ModelCapabilitiesSchema>;

export const ModelEntrySchema = z
  .strictObject({
    id: z.string().min(1).describe("the APP model id (stable — it enters the runKey fingerprint)"),
    wireId: z.string().min(1).describe("what goes on the wire for this model"),
    kind: z.enum(["image", "video"]).describe("which generator kind offers it"),
    label: z.string().describe("picker label"),
    tier: z.enum(["cheap", "standard", "premium"]).describe("picker grouping"),
    testModeWireId: z.string().optional().describe("the cheap wire stand-in used while the provider's test mode is on"),
    capabilities: ModelCapabilitiesSchema,
    ui: z
      .strictObject({
        iconLetter: z.string().optional().describe("big letter on the picker tile"),
        credits: z.number().optional().describe("credit price shown in the picker"),
        badge: z.string().optional().describe('picker badge, e.g. "New", "Low priority"'),
        tags: z.array(z.string()).optional().describe("picker filter chips this model matches"),
        description: z.string().optional().describe("one picker line"),
      })
      .optional()
      .describe("picker presentation (never wire data)"),
    price: z
      .strictObject({
        unit: z.literal("credits").describe("what the price is counted in"),
        perItem: z.number().nonnegative().optional().describe("credits for each picture or clip a request makes"),
        perSecond: z.number().nonnegative().optional().describe("credits for each second of each clip"),
        note: z.string().optional().describe("the price in the provider's own words"),
        asOf: z.string().optional().describe('when the price was last checked, e.g. "2026-12"'),
      })
      .optional()
      .describe("what a request costs — the spend gate's quote (quoteFor); absent = not known, so only a person can run it (catalog metadata, never wire data)"),
  })
  .describe("one catalog entry");
export type ModelEntry = z.infer<typeof ModelEntrySchema>;

export const ModelCatalogSchema = z
  .array(ModelEntrySchema)
  .min(1)
  .superRefine((models, ctx) => {
    const seen = new Set<string>();
    models.forEach((m, i) => {
      if (seen.has(m.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: `duplicate model id "${m.id}"` });
      seen.add(m.id);
    });
  })
  .describe("a provider's models.json");
export type ModelCatalog = z.infer<typeof ModelCatalogSchema>;

/** Validate a models.json payload; a bad entry is a TERMINAL error naming the field. */
export function parseModelCatalog(providerId: string, input: unknown): ModelCatalog {
  const r = ModelCatalogSchema.safeParse(input);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `models[${i.path.join(".")}]: ${i.message}`);
    throw new KernelError("BAD_MANIFEST", `Provider "${providerId}" ships an invalid models.json.`, `Fix these fields:\n${lines.join("\n")}`);
  }
  return r.data;
}

/* ------------------------------ the requests ----------------------------- */

/** One generation request, provider-agnostic. `extras` carries the provider's
 *  own per-node settings (`node.data.extras[providerId]`, validated by its
 *  extrasSchema); unknown keys are preserved, never dropped (F13). */
export interface GenRequest {
  kind: "image" | "video";
  modelId: string;
  prompt: string;
  aspect: string;
  durationSec?: number;
  /** ingredient references: the bytes' handle, plus the provider's own id when it already holds the media */
  refs: GenRef[];
  frames?: { first?: GenRef; last?: GenRef };
  seed?: number;
  /** how many results this ONE request asks for (a batch — never N requests); default 1 */
  count?: number;
  /** a stable key for the Run click — idempotent submits reuse it */
  requestKey?: string;
  extras: Record<string, unknown>;
}

/** what one delivered item of a batch carries back */
export interface ProviderBatchItem {
  blob: Blob;
  poster?: Blob;
  provider?: ProviderMediaRef;
  /** what the provider knows of the item, when it knows it (a replayed recording does): its size and a clip's length */
  width?: number;
  height?: number;
  durationSec?: number;
}

/** a completed batch: `items` in delivery order, `errors` for the slots the provider refused or never delivered */
export interface ProviderBatch {
  expected: number;
  items: ProviderBatchItem[];
  errors: string[];
  /** the provider's ids of the references it uploaded on the way, by request index */
  refs?: { index: number; provider: ProviderMediaRef }[];
}

/** What poll() reports; `pct`/`note` feed the run's progress heartbeat. */
export interface GenPollStatus {
  state: "queued" | "running" | "done" | "failed";
  pct?: number;
  note?: string;
  /** present when state is "failed" — becomes the JOB_FAILED message */
  error?: string;
}

/** What a generation-provider plugin implements (spec §3.1). */
export interface GenerationProvider {
  id: string; // "google-flow"
  label: string;
  models: ModelCatalog;
  /** true = nothing this provider makes costs anything real (the replay provider): its quotes say `simulated` */
  simulated?: boolean;
  capabilities(modelId: string): ModelCapabilities;
  submit(req: GenRequest, signal: AbortSignal): Promise<{ jobId: string }>;
  poll(jobId: string, signal: AbortSignal): Promise<GenPollStatus>;
  download(jobId: string, signal: AbortSignal): Promise<Blob>;
  /** every item of a completed batch (a provider without it delivers one item through `download`) */
  downloadAll?(jobId: string, signal: AbortSignal): Promise<ProviderBatch>;
  cancel?(jobId: string): Promise<void>;
  /** 2026-10-11: "is this failure worth ONE more try?" — the kit re-submits the whole request once after `retryDelayMs` when
   *  it answers true (a provider's account-activity refusal passed on the retry in the owner's test); never for a timeout or a cancel */
  shouldRetry?(error: GenApiError): boolean;
  retryDelayMs?: number;
  /** how often the KIT polls (ms); default 2500 — the loop lives kit-side */
  pollIntervalMs?: number;
  /** give-up deadline (ms); default 10 min — the kit throws TIMEOUT past it */
  pollTimeoutMs?: number;
}

/* ------------------------------ the poll loop ---------------------------- */

/**
 * THE kit-owned job loop: submit → poll until done/failed → download. The
 * provider never sleeps or loops — cadence, abort handling, progress
 * heartbeats and the courtesy `cancel()` on abort all live here, which is
 * what makes every provider's cancellation behavior identical by construction.
 */
export async function runProviderJob(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx = {}): Promise<Blob> {
  return runProviderRequest(provider, req, tctx, (jobId, signal) => provider.download(jobId, signal));
}

/**
 * The batch twin of runProviderJob: ONE submit, the same poll loop, then
 * `downloadAll` (or, for a provider without it, the single download as a
 * one-item batch). Never N submits — a ×4 is one request.
 */
export async function runProviderBatch(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx = {}): Promise<ProviderBatch> {
  return runProviderRequest(provider, req, tctx, async (jobId, signal) => {
    if (provider.downloadAll) return provider.downloadAll(jobId, signal);
    const blob = await provider.download(jobId, signal);
    return { expected: 1, items: [{ blob }], errors: [] };
  });
}

/** how many times the kit re-submits a request the provider calls transient (one: a refusal twice is a refusal) */
export const MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 5000;

async function runProviderRequest<T>(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx, deliver: (jobId: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = tctx.signal ?? new AbortController().signal;
  for (let attempt = 0; ; attempt++) {
    try {
      return await runProviderOnce(provider, req, tctx, signal, deliver);
    } catch (e) {
      const transient = attempt < MAX_RETRIES && !signal.aborted && e instanceof GenApiError && e.code !== "TIMEOUT" && e.code !== "CANCELLED" && provider.shouldRetry?.(e) === true;
      if (!transient) throw e;
      tctx.progress?.(undefined, `the provider refused this once (${e.message}) — trying again`);
      await abortableSleep(provider.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS, signal);
    }
  }
}

async function runProviderOnce<T>(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx, signal: AbortSignal, deliver: (jobId: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  throwIfAborted(signal, "submit");
  const { jobId } = await provider.submit(req, signal);
  const timeoutMs = provider.pollTimeoutMs ?? 10 * 60_000;
  const deadline = Date.now() + timeoutMs;
  const timedOut = () => new GenApiError(`Timed out waiting for job ${jobId}.`, { code: "TIMEOUT", detail: `pollTimeoutMs=${timeoutMs}` });
  let done = false; // once true, the job is complete server-side — a cancel would hit a finished, billed job (review S7)
  try {
    for (;;) {
      throwIfAborted(signal, "a poll");
      if (Date.now() > deadline) throw timedOut();
      // race the poll itself against the remaining deadline: a provider whose
      // wire ACCEPTS the connection and never answers must still TIMEOUT
      // instead of parking the run "generating" forever (review S6)
      const status = await Promise.race([
        provider.poll(jobId, signal),
        abortableSleep(Math.max(1, deadline - Date.now()), signal).then(() => {
          throw timedOut();
        }),
      ]);
      if (status.state === "failed") {
        throw new GenApiError(status.error ?? "The provider reported the job failed.", { code: "JOB_FAILED" });
      }
      if (status.state === "done") {
        done = true;
        break;
      }
      tctx.progress?.(status.pct, status.note); // queued/running heartbeats only — done goes straight to the download note
      await abortableSleep(provider.pollIntervalMs ?? 2500, signal);
    }
    throwIfAborted(signal, "the download");
    tctx.progress?.(undefined, "downloading media…"); // a heartbeat, so a long download never looks stalled (the wording is pinned)
    return await deliver(jobId, signal);
  } catch (e) {
    // giving up on a submitted, possibly credit-spending remote job — abort OR
    // timeout — fires the courtesy cancel so it stops burning (review M3)…
    // unless the job already COMPLETED server-side: cancelling a finished,
    // billed job could make a provider delete the asset (review S7).
    const gaveUp = signal.aborted || (e instanceof GenApiError && e.code === "TIMEOUT");
    if (gaveUp && !done) void provider.cancel?.(jobId).catch(() => {});
    if (signal.aborted) throw cancelledError(`job ${jobId} aborted`);
    throw e;
  }
}

/* ------------------------- the generic transport -------------------------- */

/** the colour a result carries when nobody decoded its pixels (the card's colour tier; the picture replaces it) */
const UNDECODED_COLOR = "#3a3a3a";

/**
 * The transport of a provider that needs no post-processing of its own (the replay provider): every request is ONE
 * batch through the kit's loop (`runProviderBatch`) — a single picture or clip is a batch of one — and each delivered
 * item becomes a result with the size and length the provider reported, else the request's render size. The
 * request's `extras` ride on as `GenRequest.extras` (a video's sub-mode first, as the provider's own transport sends
 * it). A provider that inspects pixels or fetches posters builds its own transport instead.
 */
export function providerTransport(provider: GenerationProvider): GenTransport {
  const toRequest = (breq: GenBatchRequest): GenRequest => {
    if (breq.kind === "image") {
      const r = breq.req;
      return { kind: "image", modelId: String(r.model), prompt: r.prompt, aspect: r.aspect, refs: r.refs ?? [], count: breq.count, seed: r.seed, ...(r.requestKey ? { requestKey: r.requestKey } : {}), extras: { ...(r.extras ?? {}) } };
    }
    const r = breq.req;
    return {
      kind: "video",
      modelId: String(r.model),
      prompt: r.prompt,
      aspect: r.aspect,
      durationSec: r.durationSec,
      refs: r.refs ?? [],
      ...(r.frames ? { frames: r.frames } : {}),
      count: breq.count,
      seed: r.seed,
      ...(r.requestKey ? { requestKey: r.requestKey } : {}),
      extras: { subMode: r.subMode, ...(r.extras ?? {}) },
    };
  };
  const transport: GenTransport = {
    async generateImage(req, ctx) {
      const out = await transport.generateBatch!({ kind: "image", req, count: 1 }, ctx);
      const item = out.items[0];
      if (!item?.ok) throw new GenApiError(item?.error ?? "No image was delivered.", { code: "JOB_FAILED" });
      return item.result as GenImageResult;
    },
    async generateVideo(req, ctx) {
      const out = await transport.generateBatch!({ kind: "video", req, count: 1 }, ctx);
      const item = out.items[0];
      if (!item?.ok) throw new GenApiError(item?.error ?? "No video was delivered.", { code: "JOB_FAILED" });
      return item.result as GenVideoResult;
    },
    async generateBatch(breq, ctx) {
      const batch = await runProviderBatch(provider, toRequest(breq), ctx);
      const { width, height } = breq.req;
      const items: GenBatchOutcome["items"] = batch.items.map((it) => {
        const base = { blob: it.blob, width: it.width ?? width, height: it.height ?? height, avgColor: UNDECODED_COLOR, ...(it.provider ? { provider: it.provider } : {}) };
        if (breq.kind === "image") return { ok: true as const, result: base satisfies GenImageResult };
        const video: GenVideoResult = { ...base, poster: it.poster ?? new Blob([], { type: "image/jpeg" }), ...(it.durationSec !== undefined ? { durationSec: it.durationSec } : {}) };
        return { ok: true as const, result: video };
      });
      for (const error of batch.errors) items.push({ ok: false, error: `JOB_FAILED: ${error}` });
      while (items.length < breq.count) items.push({ ok: false, error: "JOB_FAILED: the provider delivered fewer items than requested." });
      return { items: items.slice(0, breq.count) };
    },
  };
  return transport;
}
