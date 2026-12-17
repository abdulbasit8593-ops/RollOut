/**
 * The gen-kit TRANSPORT SEAM (FP1-1, 3b) — everything mechanism-agnostic that
 * used to live in `flow/flowTypes.ts` under Google-flavored names. The engine
 * (engine.ts + jobQueue.ts + genFeature.ts) is written against these types
 * and never sees HTTP; a provider plugin implements `GenerationProvider`
 * (provider.ts) and the kit adapts it into this transport shape.
 *
 * (The task-3 `flowTypes.ts` compat shim that re-exported the old `Flow*`
 * names is GONE — the task-7 I15 sweep deleted src/gen/ entirely; the
 * providerIsolation gate proves it stays dead.)
 */
import type { Aspect, ModelId, ProviderMediaRef, VideoModelId, VideoMode } from "../../types";
import type { EventCtx } from "../../kernel/protocol/events";
import type { MediaHandle } from "../../kernel/protocol/media";

/**
 * One reference the generator feeds the provider (a canvas card): where the
 * bytes live, and — when the provider already holds this media — its id there,
 * so the provider can attach by id instead of uploading the bytes again.
 */
export interface GenRef {
  handle: MediaHandle;
  /** the provider's own id of this media, when known (`node.data.provider`) */
  providerMediaId?: string;
  /** the canvas card, so a fresh upload can be stamped back onto it */
  nodeId?: string;
}

/** Priority lane a job is submitted on (provider-side and local-queue-side). */
export type JobPriority = "low" | "normal" | "high";

/** Lifecycle phases a job reports back to the UI ("cancelled" since Phase 4). */
export type JobPhase = "queued" | "generating" | "ready" | "failed" | "cancelled";

export interface GenImageRequest {
  prompt: string;
  model: ModelId | string;
  aspect: Aspect;
  /** render size the card expects (from ASPECT_RENDER) */
  width: number;
  height: number;
  seed: number;
  priority: JobPriority;
  /** the generator's ingredient references (images; videos where the model allows) */
  refs?: GenRef[];
  /** a stable key for the whole Run click — a provider that supports idempotent submits reuses it */
  requestKey?: string;
  /** the provider's own settings for this request (`GenRequest.extras` — a plan's slot and part for the replay provider);
   *  a transport built with `providerTransport` passes them on, a transport that does not read them ignores them */
  extras?: Record<string, unknown>;
}

export interface GenImageResult {
  blob: Blob;
  width: number;
  height: number;
  avgColor: string;
  /** the provider's identity of the media, when it has one (quality downloads, reference reuse) */
  provider?: ProviderMediaRef;
}

export interface GenVideoRequest {
  prompt: string;
  model: VideoModelId | string;
  aspect: Aspect;
  /** the frames vs ingredients sub-mode (frames requires a start ref) */
  subMode: VideoMode;
  width: number;
  height: number;
  durationSec: number;
  seed: number;
  priority: JobPriority;
  /** ingredients (ingredients mode) */
  refs?: GenRef[];
  /** the first / last frame images (frames mode) */
  frames?: { first?: GenRef; last?: GenRef };
  requestKey?: string;
  /** the provider's own settings for this request (see GenImageRequest.extras) */
  extras?: Record<string, unknown>;
}

export interface GenVideoResult {
  blob: Blob;
  poster: Blob;
  width: number;
  height: number;
  avgColor: string;
  provider?: ProviderMediaRef;
  /** the clip's length in seconds, when the provider knows it (a replayed recording does) */
  durationSec?: number;
}

/**
 * A BATCH: one Run click asking for N results is ONE request to the provider
 * (the reference provider's "×4" is a single generation that comes back as one row of
 * four), never N requests. The outcome has exactly `count` slots, in order;
 * a slot the provider could not deliver carries its own reason (Google's
 * text for a refused tile, "delivered fewer items than requested" for a
 * missing one). `refs` reports the provider's ids of the references it
 * uploaded on the way, so the cards can remember them.
 */
export type GenBatchRequest = { kind: "image"; req: GenImageRequest; count: number } | { kind: "video"; req: GenVideoRequest; count: number };

export type GenBatchItem = { ok: true; result: GenImageResult | GenVideoResult } | { ok: false; error: string };

export interface GenBatchOutcome {
  items: GenBatchItem[];
  /** references the provider now holds: which card, under which id */
  refs?: { nodeId?: string; provider: ProviderMediaRef }[];
}

/**
 * What the owner hands a transport for ONE job (Phase 4, F2):
 *   signal   — abort it to cancel; the transport passes it to every fetch and
 *              races every sleep against it, then throws CANCELLED.
 *   progress — enrich the run ("still queued, 45 s"); the kernel treats each
 *              call as a heartbeat, so a polling job never looks stalled.
 */
export interface TransportCtx {
  signal?: AbortSignal;
  progress?: (pct?: number, note?: string) => void;
  /** correlation ids (runId, nodeId, commandId…) for the transport's own terminal lines; `projectId` (else the run's)
   *  names the project of a numbered request's ledger lines */
  ctx?: EventCtx;
  /** the plan a request is for, when it is for one — its ledger lines name it */
  planId?: string;
}

/** What a generator implementation must provide (the kit's execution seam). */
export interface GenTransport {
  generateImage(req: GenImageRequest, ctx?: TransportCtx): Promise<GenImageResult>;
  generateVideo(req: GenVideoRequest, ctx?: TransportCtx): Promise<GenVideoResult>;
  /** N results from ONE provider request; a transport without it gets N single calls inside one job (the engine adapts) */
  generateBatch?(req: GenBatchRequest, ctx?: TransportCtx): Promise<GenBatchOutcome>;
}

/** Machine-readable error codes surfaced on cards and in the terminal. */
export type GenErrorCode =
  | "SPEC_MISSING" // a provider's wire spec is absent — endpoints unimplemented
  | "NOT_CONFIGURED" // base URL / API key absent
  | "HTTP" // non-2xx from the API
  | "TIMEOUT" // poll deadline exceeded
  | "JOB_FAILED" // the provider reported the job itself failed
  | "BAD_RESPONSE" // response didn't match the expected shape
  | "NETWORK" // fetch threw (offline, DNS, CORS…)
  | "CANCELLED"; // the owner aborted the job (Phase 4) — never an error on cards or in the terminal

/**
 * The one error type a transport/provider throws. `message` is short and
 * card-safe; `detail` carries the full payload (response body, stack) for the
 * terminal's copy button. (Historically named FlowApiError — same class.)
 */
export class GenApiError extends Error {
  readonly code: GenErrorCode;
  readonly status?: number;
  readonly detail?: string;

  constructor(message: string, opts: { code: GenErrorCode; status?: number; detail?: string }) {
    super(message);
    this.name = "GenApiError";
    this.code = opts.code;
    this.status = opts.status;
    this.detail = opts.detail;
  }
}

/** Normalize any thrown value into (message, detail) for cards + terminal. */
export function errorParts(err: unknown): { message: string; detail?: string } {
  if (err instanceof GenApiError) {
    const head = err.status ? `${err.code} (HTTP ${err.status})` : err.code;
    return { message: `${head}: ${err.message}`, detail: err.detail ?? err.stack };
  }
  if (err instanceof Error) return { message: err.message, detail: err.stack };
  return { message: String(err) };
}

/** The one CANCELLED error the stack throws — cards/terminal treat it as a calm state, not a failure. */
export function cancelledError(detail?: string): GenApiError {
  return new GenApiError("Cancelled.", { code: "CANCELLED", detail });
}

/**
 * True for anything that means "the owner stopped this": our CANCELLED error,
 * the DOM AbortError a fetch throws when its signal aborts, or any duck-typed
 * error with code CANCELLED. Callers check this BEFORE wrapping into NETWORK.
 */
export function isCancellation(err: unknown): boolean {
  if (err instanceof GenApiError) return err.code === "CANCELLED";
  if (typeof err === "object" && err !== null) {
    const e = err as { name?: unknown; code?: unknown };
    return e.name === "AbortError" || e.code === "CANCELLED";
  }
  return false;
}
