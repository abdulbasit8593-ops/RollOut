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
import type { MediaHandle } from "../../kernel/protocol/media";
import { GenApiError, cancelledError, type TransportCtx } from "./transport";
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
  refs: MediaHandle[];
  frames?: { first?: MediaHandle; last?: MediaHandle };
  seed?: number;
  extras: Record<string, unknown>;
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
  capabilities(modelId: string): ModelCapabilities;
  submit(req: GenRequest, signal: AbortSignal): Promise<{ jobId: string }>;
  poll(jobId: string, signal: AbortSignal): Promise<GenPollStatus>;
  download(jobId: string, signal: AbortSignal): Promise<Blob>;
  cancel?(jobId: string): Promise<void>;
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
  const signal = tctx.signal ?? new AbortController().signal;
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
    return await provider.download(jobId, signal);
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
