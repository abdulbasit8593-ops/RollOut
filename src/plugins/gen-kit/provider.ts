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
 *
 * REQUEST NUMBERS (FR-PAY-04): a request that carries a `requestKey` is a paid request with a number of its own. The
 * kit writes an `intent` line in the ledger (src/kernel/spend/ledger.ts) and WAITS for it to be stored before
 * `submit` — a ledger that cannot be written refuses the send — then a `sent` line with the job id, then an `outcome`
 * line when it ends for sure. After a restart, an intent with no outcome is UNFINISHED: `resolveRequest` asks the
 * provider about that number (its `lookup`, else the SAME request again to a provider that `dedupesRequestKey`, else
 * nothing is sent) instead of paying again, and a recovered result goes to the handler `registerRequestResume` named
 * for the key's prefix. Nothing is re-sent by itself.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { PRICE_UNITS, type PriceUnit } from "../../kernel/protocol/commands";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { ledger as appLedger, type Ledger, type LedgerLine, type LedgerOutcome, type UnfinishedRequest } from "../../kernel/spend/ledger";
import type { ProviderMediaRef } from "../../types";
import { GenApiError, cancelledError, errorParts, isCancellation, type GenBatchOutcome, type GenBatchRequest, type GenImageResult, type GenRef, type GenTransport, type GenVideoResult, type TransportCtx } from "./transport";
import { abortableSleep, throwIfAborted } from "./abortable";
import { quoteFor } from "./catalog";
import { getGenerationProvider } from "./registry";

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
        unit: z.enum(PRICE_UNITS).describe("what the price is counted in: the provider's credits, or usd (US dollars)"),
        perItem: z.number().nonnegative().optional().describe("the price of each picture or clip a request makes, in unit"),
        perSecond: z.number().nonnegative().optional().describe("the price of each second of each clip, in unit"),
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
  /** true = the provider answers the SAME job for the same `requestKey` (sending a request again with its key never pays
   *  twice): an unfinished request can be resolved by sending it again */
  dedupesRequestKey?: boolean;
  /** "do you have this request?" — by its number and, when one was recorded, its job id: found (with the job's state),
   *  not found (the provider never got it), or "unknown" (the provider cannot tell) */
  lookup?(q: { requestKey: string; jobId: string | null }, signal: AbortSignal): Promise<{ found: true; jobId: string; status: GenPollStatus } | { found: false } | { found: "unknown" }>;
  /** what is left on the account the provider uses now; null = it cannot say */
  balance?(signal: AbortSignal): Promise<{ amount: number; unit: PriceUnit } | null>;
  /** which account the provider uses now — a label the person recognises; null = not known */
  account?(): string | null;
}

/* ------------------------------ the poll loop ---------------------------- */

/**
 * THE kit-owned job loop: submit → poll until done/failed → download. The
 * provider never sleeps or loops — cadence, abort handling, progress
 * heartbeats and the courtesy `cancel()` on abort all live here, which is
 * what makes every provider's cancellation behavior identical by construction.
 * A request with a `requestKey` is written in the ledger first (see the top of this file).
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
  return runProviderRequest(provider, req, tctx, deliverBatch(provider));
}

/** a finished job's items as a batch (a provider without `downloadAll` delivers one item) */
function deliverBatch(provider: GenerationProvider): (jobId: string, signal: AbortSignal) => Promise<ProviderBatch> {
  return async (jobId, signal) => {
    if (provider.downloadAll) return provider.downloadAll(jobId, signal);
    const blob = await provider.download(jobId, signal);
    return { expected: 1, items: [{ blob }], errors: [] };
  };
}

/** how many times the kit re-submits a request the provider calls transient (one: a refusal twice is a refusal) */
export const MAX_RETRIES = 1;
const DEFAULT_RETRY_DELAY_MS = 5000;

/** the fields every ledger line of one numbered request carries */
interface RequestRecord {
  requestKey: string;
  providerId: string;
  projectId: string | null;
  planId?: string;
}

/** the request numbers this session is working on right now (a kit loop or a resolve): never resolved twice at once */
const inFlight = new Set<string>();

/** Is this request number being worked on in this session right now? (spend.unfinished marks it; spend.resolve refuses it) */
export function isRequestInFlight(requestKey: string): boolean {
  return inFlight.has(requestKey);
}

/** Write the intent and wait until it is stored: the quote's share, the project, the plan, the whole request. */
async function openIntent(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx): Promise<RequestRecord> {
  const requestKey = req.requestKey!;
  const runId = tctx.ctx?.runId;
  const projectId = tctx.ctx?.projectId ?? (runId ? runRegistry.getRun(runId)?.projectId : undefined) ?? null;
  const rec: RequestRecord = { requestKey, providerId: provider.id, projectId, ...(tctx.planId ? { planId: tctx.planId } : {}) };
  const seconds = req.kind === "video" ? req.durationSec : undefined;
  const q = quoteFor(provider.id, req.modelId, { count: req.count ?? 1, ...(seconds !== undefined ? { seconds } : {}), kind: req.kind });
  try {
    await appLedger.write({ kind: "intent", ...rec, ...(q.amount !== null ? { amount: q.amount } : {}), unit: q.unit, request: req, note: q.items });
  } catch (e) {
    throw new KernelError("NOT_AVAILABLE", "The ledger could not be written; nothing was sent.", errorParts(e).message);
  }
  return rec;
}

/**
 * How a numbered request ended, for its `outcome` line — or null when nobody can be sure: then no outcome is written and
 * the request stays unfinished, so a person can ask the provider about it. Sure endings are few: a cancel, the provider
 * saying the job failed (JOB_FAILED, also its refusal of the submit), and — only before a job id existed — a provider
 * that is not configured or has no wire spec (nothing left) or an HTTP 4xx answer to the submit (refused, no job). Everything else may have
 * reached the provider and made a job: a time-out, a lost connection, a 5xx, an answer the app could not read
 * (BAD_RESPONSE after the POST left), any error that is not the provider's own, and every error after a job id.
 */
function endingOf(e: unknown, submitted: boolean): Exclude<LedgerOutcome, "unknown"> | null {
  if (isCancellation(e)) return "cancelled";
  if (!(e instanceof GenApiError)) return null;
  if (e.code === "JOB_FAILED") return "failed"; // the provider said so
  if (submitted) return null;
  if (e.code === "NOT_CONFIGURED" || e.code === "SPEC_MISSING") return "failed"; // thrown before anything left
  if (e.code === "HTTP" && e.status !== undefined && e.status >= 400 && e.status < 500) return "failed"; // refused: no job
  return null;
}

async function runProviderRequest<T>(provider: GenerationProvider, req: GenRequest, tctx: TransportCtx, deliver: (jobId: string, signal: AbortSignal) => Promise<T>): Promise<T> {
  if (!req.requestKey) return runRecorded(provider, req, tctx, deliver, null);
  inFlight.add(req.requestKey);
  try {
    const rec = await openIntent(provider, req, tctx); // on disk BEFORE the request leaves
    return await runRecorded(provider, req, tctx, deliver, rec);
  } finally {
    inFlight.delete(req.requestKey);
  }
}

/** what one run of the loop saw: a job id once a submit returned one, and the ending it recorded (null = none) */
interface RunReport {
  jobId: string | null;
  submits: number;
  ending?: LedgerOutcome | null;
}

/** The submit → poll → deliver loop with its one retry; with a record, the `sent` lines and the ending's `outcome` line.
 *  `recordDone: false` leaves the "done" line to the caller (a resolve writes it after the result is placed). */
async function runRecorded<T>(
  provider: GenerationProvider,
  req: GenRequest,
  tctx: TransportCtx,
  deliver: (jobId: string, signal: AbortSignal) => Promise<T>,
  rec: RequestRecord | null,
  o: { recordDone?: boolean; report?: RunReport; ledger?: Ledger } = {},
): Promise<T> {
  const signal = tctx.signal ?? new AbortController().signal;
  const seen: RunReport = o.report ?? { jobId: null, submits: 0 };
  const ledger = o.ledger ?? appLedger;
  const onSent = async (jobId: string): Promise<void> => {
    seen.jobId = jobId;
    if (rec) await ledger.append({ kind: "sent", ...rec, jobId });
  };
  let value: T;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        value = await runProviderOnce(provider, req, tctx, signal, deliver, onSent, seen);
        break;
      } catch (e) {
        const transient = attempt < MAX_RETRIES && !signal.aborted && e instanceof GenApiError && e.code !== "TIMEOUT" && e.code !== "CANCELLED" && provider.shouldRetry?.(e) === true;
        if (!transient) throw e;
        tctx.progress?.(undefined, `the provider refused this once (${e.message}) — trying again`);
        await abortableSleep(provider.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS, signal);
      }
    }
  } catch (e) {
    const ending = rec ? endingOf(signal.aborted ? cancelledError() : e, seen.jobId !== null) : null;
    seen.ending = ending;
    if (rec && ending) await ledger.append({ kind: "outcome", ...rec, ...(seen.jobId ? { jobId: seen.jobId } : {}), outcome: ending, note: errorParts(e).message });
    throw e;
  }
  seen.ending = "done";
  if (rec && o.recordDone !== false) await ledger.append({ kind: "outcome", ...rec, ...(seen.jobId ? { jobId: seen.jobId } : {}), outcome: "done" });
  return value;
}

async function runProviderOnce<T>(
  provider: GenerationProvider,
  req: GenRequest,
  tctx: TransportCtx,
  signal: AbortSignal,
  deliver: (jobId: string, signal: AbortSignal) => Promise<T>,
  onSent?: (jobId: string) => Promise<void>,
  report?: RunReport,
): Promise<T> {
  throwIfAborted(signal, "submit");
  if (report) report.submits++;
  const { jobId } = await provider.submit(req, signal);
  await onSent?.(jobId);
  return followJob(provider, jobId, tctx, signal, deliver);
}

/** Poll a job the provider has until it ends, then deliver it — the loop a submit leads into, and the one a resolve
 *  follows a found job with (no new submit). */
async function followJob<T>(provider: GenerationProvider, jobId: string, tctx: TransportCtx, signal: AbortSignal, deliver: (jobId: string, signal: AbortSignal) => Promise<T>): Promise<T> {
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

/* --------------------------- resolving a request --------------------------- */

/** Who turns a recovered result into cards or takes, by request-key prefix (`plan:` is the production plugin's). */
type RequestResume = (intent: LedgerLine, batch: ProviderBatch) => Promise<void>;
const resumers = new Map<string, RequestResume>();

/** Name who places a recovered result of the requests whose key starts with `prefix`; the disposer forgets it. With no
 *  handler for a key, a resolve records the outcome and the bytes are not placed. */
export function registerRequestResume(prefix: string, fn: RequestResume): () => void {
  resumers.set(prefix, fn);
  return () => {
    if (resumers.get(prefix) === fn) resumers.delete(prefix);
  };
}

/** the handler of the longest prefix a key starts with */
function resumerFor(requestKey: string): RequestResume | undefined {
  let best: [string, RequestResume] | undefined;
  for (const [prefix, fn] of resumers) if (requestKey.startsWith(prefix) && (!best || prefix.length > best[0].length)) best = [prefix, fn];
  return best?.[1];
}

/** What a provider can do about an unfinished request of its, in the order a resolve tries them. */
export type ResolveWay = "lookup" | "resend" | "cannotTell" | "providerOff";

export function resolveWayOf(providerId: string): ResolveWay {
  const p = getGenerationProvider(providerId);
  if (!p) return "providerOff";
  if (p.lookup) return "lookup";
  if (p.dedupesRequestKey === true) return "resend";
  return "cannotTell";
}

/** the words a person reads for each way */
export const RESOLVE_WAY_WORDS: Record<ResolveWay, string> = {
  lookup: "The app can ask the provider about this request number: a job it has is followed to its end (nothing is sent again); one it never got is marked failed.",
  resend:
    "The app can send the same request again with the same number: the provider answers the job it already has (no second charge). If it never got the request, this makes it now.",
  cannotTell:
    "The app cannot ask this provider about one request, and sending it again could pay twice. Check the provider's own page for this job, then close the row here: it is recorded as unknown and nothing is sent.",
  providerOff: "The provider of this request is not switched on: switch it on, then ask again.",
};

export interface ResolveAnswer {
  requestKey: string;
  /** what the app did: asked the provider's lookup, sent the same request again, or nothing */
  asked: "lookup" | "resend" | "nothing";
  /** how the request ended */
  outcome: LedgerOutcome;
  /** an outcome line was written (false = it stays unfinished: ask again later) */
  recorded: boolean;
  /** submits made while resolving (0 for a lookup; 1 for a resend — 2 when the provider's one retry ran) */
  submits: number;
  /** a resume handler placed the recovered result */
  placed: boolean;
  note: string;
}

/**
 * Ask the provider about an unfinished request (spend.resolve): its `lookup` — found → the job is polled to its end
 * through the kit's loop with no new submit; not found → failed, "the provider never got it", nothing re-sent — else,
 * for a provider that `dedupesRequestKey`, the SAME stored request with the SAME key (it answers the job it has) —
 * else "cannot tell" and nothing is sent. The outcome is recorded; a recovered result goes to the request's resume
 * handler. An ending nobody can be sure of (a time-out, a lost connection) records nothing: ask again later.
 */
export async function resolveRequest(u: UnfinishedRequest, o: { signal?: AbortSignal; ledger?: Ledger } = {}): Promise<ResolveAnswer> {
  const ledger = o.ledger ?? appLedger;
  const { intent } = u;
  const requestKey = intent.requestKey;
  if (!requestKey || !intent.providerId) throw new KernelError("BAD_PARAMS", "That ledger line is not a request intent.", JSON.stringify(intent));
  if (inFlight.has(requestKey)) {
    throw new KernelError("BUSY", "This request is still being worked on in this session.", "Its run records its own outcome; wait for it to end (the Activity tab shows it).");
  }
  const provider = getGenerationProvider(intent.providerId);
  if (!provider) throw new KernelError("NOT_AVAILABLE", `The provider "${intent.providerId}" is not switched on.`, "Switch its plugin on in Settings → Plugins, then ask again.");
  const signal = o.signal ?? new AbortController().signal;
  const rec: RequestRecord = { requestKey, providerId: provider.id, projectId: intent.projectId, ...(intent.planId ? { planId: intent.planId } : {}) };
  const tctx: TransportCtx = { signal, ...(intent.planId ? { planId: intent.planId } : {}) };
  const report: RunReport = { jobId: null, submits: 0 };
  const answer = async (asked: ResolveAnswer["asked"], outcome: LedgerOutcome, note: string, extra: { jobId?: string | null; placed?: boolean } = {}): Promise<ResolveAnswer> => {
    await ledger.append({ kind: "outcome", ...rec, ...(extra.jobId ? { jobId: extra.jobId } : {}), outcome, note: `asked the provider: ${note}` });
    return { requestKey, asked, outcome, recorded: true, submits: report.submits, placed: extra.placed === true, note };
  };
  const unsure = (asked: ResolveAnswer["asked"], e: unknown): ResolveAnswer => ({
    requestKey,
    asked,
    outcome: "unknown",
    recorded: false,
    submits: report.submits,
    placed: false,
    note: `The provider did not give a sure answer (${errorParts(e).message}); the request stays unfinished — ask again later.`,
  });
  /** a recovered batch: to its resume handler, then the done line saying whether it was placed */
  const recovered = async (asked: ResolveAnswer["asked"], batch: ProviderBatch, jobId: string | null): Promise<ResolveAnswer> => {
    const fn = resumerFor(requestKey);
    if (!fn) return answer(asked, "done", `the result came back (${batch.items.length} of ${batch.expected}); nothing places results of this kind, so they were not placed`, { jobId });
    try {
      await fn(intent, batch);
      return answer(asked, "done", `the result came back (${batch.items.length} of ${batch.expected}) and was placed`, { jobId, placed: true });
    } catch (e) {
      return answer(asked, "done", `the result came back (${batch.items.length} of ${batch.expected}) but could not be placed: ${errorParts(e).message}`, { jobId });
    }
  };

  inFlight.add(requestKey);
  try {
    if (provider.lookup) {
      let found: Awaited<ReturnType<NonNullable<GenerationProvider["lookup"]>>>;
      try {
        found = await provider.lookup({ requestKey, jobId: u.jobId }, signal);
      } catch (e) {
        return unsure("lookup", e); // the question did not get through: nothing is known, nothing was sent
      }
      if (found.found === true) {
        if (found.status.state === "failed") return await answer("lookup", "failed", found.status.error ?? "the provider says the job failed", { jobId: found.jobId });
        let batch: ProviderBatch;
        try {
          batch = await followJob(provider, found.jobId, tctx, signal, deliverBatch(provider)); // no new submit
        } catch (e) {
          const ending = endingOf(e, true);
          if (!ending) return unsure("lookup", e);
          return await answer("lookup", ending, errorParts(e).message, { jobId: found.jobId });
        }
        return await recovered("lookup", batch, found.jobId);
      }
      if (found.found === false) return await answer("lookup", "failed", "the provider never got it; nothing was sent again (run the work again if you still want it)");
      if (provider.dedupesRequestKey !== true) return await answer("lookup", "unknown", "the provider cannot tell; nothing was sent");
      // the provider cannot tell, but answers the same job for the same key: sending it again is safe
    }
    if (provider.dedupesRequestKey === true) {
      const req = intent.request as GenRequest | undefined;
      if (!req || typeof req !== "object" || req.requestKey !== requestKey) return await answer("nothing", "unknown", "the stored request is missing, so it cannot be sent again; nothing was sent");
      let batch: ProviderBatch;
      try {
        batch = await runRecorded(provider, req, tctx, deliverBatch(provider), rec, { recordDone: false, report, ledger }); // the SAME request, the SAME key
      } catch (e) {
        // runRecorded wrote the outcome of a sure ending; an unsure one stays unfinished
        const ending = report.ending;
        return ending ? { requestKey, asked: "resend", outcome: ending, recorded: true, submits: report.submits, placed: false, note: errorParts(e).message } : unsure("resend", e);
      }
      return await recovered("resend", batch, report.jobId);
    }
    return await answer("nothing", "unknown", "this provider cannot be asked about one request, so a person closed it as unknown; nothing was sent");
  } finally {
    inFlight.delete(requestKey);
  }
}

/* ------------------------- the generic transport -------------------------- */

/** the colour a result carries when nobody decoded its pixels (the card's colour tier; the picture replaces it) */
const UNDECODED_COLOR = "#3a3a3a";

/**
 * A provider's batch as the transport's items, exactly `count` of them: each delivered item a result with the size
 * (and a clip's length) the provider reported, else `size`; then one failed item per refusal; then one per item the
 * provider did not deliver. The generic transport and a plugin placing a recovered batch (spend.resolve) both read it.
 */
export function itemsFromBatch(batch: ProviderBatch, kind: "image" | "video", size: { width: number; height: number }, count: number): GenBatchOutcome["items"] {
  const items: GenBatchOutcome["items"] = batch.items.map((it) => {
    const base = { blob: it.blob, width: it.width ?? size.width, height: it.height ?? size.height, avgColor: UNDECODED_COLOR, ...(it.provider ? { provider: it.provider } : {}) };
    if (kind === "image") return { ok: true as const, result: base satisfies GenImageResult };
    const video: GenVideoResult = { ...base, poster: it.poster ?? new Blob([], { type: "image/jpeg" }), ...(it.durationSec !== undefined ? { durationSec: it.durationSec } : {}) };
    return { ok: true as const, result: video };
  });
  for (const error of batch.errors) items.push({ ok: false, error: `JOB_FAILED: ${error}` });
  while (items.length < count) items.push({ ok: false, error: "JOB_FAILED: the provider delivered fewer items than requested." });
  return items.slice(0, count);
}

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
      return { items: itemsFromBatch(batch, breq.kind, { width, height }, breq.count) };
    },
  };
  return transport;
}
