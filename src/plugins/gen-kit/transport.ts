/**
 * The gen-kit TRANSPORT SEAM (FP1-1, 3b) — everything mechanism-agnostic that
 * used to live in `flow/flowTypes.ts` under Google-flavored names. The engine
 * (engine.ts + jobQueue.ts + genFeature.ts) is written against these types
 * and never sees HTTP; a provider plugin implements `GenerationProvider`
 * (provider.ts) and the kit adapts it into this transport shape.
 *
 * The old `Flow*` names stay importable as ALIASES (flowTypes.ts re-exports
 * from here) until task 4 moves the Google client into its plugin — same
 * classes, so `instanceof` keeps working across the rename.
 */
import type { Aspect, ModelId, VideoModelId, VideoMode } from "../../types";
import type { EventCtx } from "../../kernel/protocol/events";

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
}

export interface GenImageResult {
  blob: Blob;
  width: number;
  height: number;
  avgColor: string;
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
}

export interface GenVideoResult {
  blob: Blob;
  poster: Blob;
  width: number;
  height: number;
  avgColor: string;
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
  /** correlation ids (runId, nodeId, commandId…) for the transport's own terminal lines */
  ctx?: EventCtx;
}

/** What a generator implementation must provide (the kit's execution seam). */
export interface GenTransport {
  generateImage(req: GenImageRequest, ctx?: TransportCtx): Promise<GenImageResult>;
  generateVideo(req: GenVideoRequest, ctx?: TransportCtx): Promise<GenVideoResult>;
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
