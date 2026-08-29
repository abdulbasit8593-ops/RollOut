/**
 * Types for the Google Flow API integration. This file defines the TRANSPORT
 * SEAM: the engine (engine.ts + jobQueue.ts) is written against the
 * `FlowTransport` interface below and never sees HTTP. flowClient.ts is the
 * only implementation that talks to the wire — when the docs.html spec lands,
 * every endpoint path, auth header, and poll shape goes there and ONLY there.
 */
import type { Aspect, ModelId, VideoModelId, VideoMode } from "../../types";
import type { EventCtx } from "../../kernel/protocol/events";

/** Priority lane a job is submitted on (Flow-side and local-queue-side). */
export type JobPriority = "low" | "normal" | "high";

/** Lifecycle phases a job reports back to the UI ("cancelled" since Phase 4). */
export type JobPhase = "queued" | "generating" | "ready" | "failed" | "cancelled";

export interface FlowImageRequest {
  prompt: string;
  model: ModelId | string;
  aspect: Aspect;
  /** render size the card expects (from ASPECT_RENDER) */
  width: number;
  height: number;
  seed: number;
  priority: JobPriority;
}

export interface FlowImageResult {
  blob: Blob;
  width: number;
  height: number;
  avgColor: string;
}

export interface FlowVideoRequest {
  prompt: string;
  model: VideoModelId | string;
  aspect: Aspect;
  /** Flow's frames vs ingredients sub-mode (frames requires a start ref) */
  subMode: VideoMode;
  width: number;
  height: number;
  durationSec: number;
  seed: number;
  priority: JobPriority;
}

export interface FlowVideoResult {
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
 *   progress — enrich the run ("still queued at Google, 45 s"); the kernel
 *              treats each call as a heartbeat, so a polling job never looks
 *              stalled. Local implementations may report nothing.
 */
export interface TransportCtx {
  signal?: AbortSignal;
  progress?: (pct?: number, note?: string) => void;
  /** correlation ids (runId, nodeId, commandId…) for the transport's own terminal lines */
  ctx?: EventCtx;
}

/** What a generator implementation must provide. */
export interface FlowTransport {
  generateImage(req: FlowImageRequest, ctx?: TransportCtx): Promise<FlowImageResult>;
  generateVideo(req: FlowVideoRequest, ctx?: TransportCtx): Promise<FlowVideoResult>;
}

/** Machine-readable error codes surfaced on cards and in the terminal. */
export type FlowErrorCode =
  | "SPEC_MISSING" // docs.html not provided — client endpoints unimplemented
  | "NOT_CONFIGURED" // base URL / API key absent
  | "HTTP" // non-2xx from the API
  | "TIMEOUT" // poll deadline exceeded
  | "JOB_FAILED" // API reported the job itself failed
  | "BAD_RESPONSE" // response didn't match the expected shape
  | "NETWORK" // fetch threw (offline, DNS, CORS…)
  | "CANCELLED"; // the owner aborted the job (Phase 4) — never an error on cards or in the terminal

/**
 * The one error type the transport throws. `message` is short and card-safe;
 * `detail` carries the full payload (response body, stack) for the terminal's
 * copy button.
 */
export class FlowApiError extends Error {
  readonly code: FlowErrorCode;
  readonly status?: number;
  readonly detail?: string;

  constructor(message: string, opts: { code: FlowErrorCode; status?: number; detail?: string }) {
    super(message);
    this.name = "FlowApiError";
    this.code = opts.code;
    this.status = opts.status;
    this.detail = opts.detail;
  }
}

/** Normalize any thrown value into (message, detail) for cards + terminal. */
export function errorParts(err: unknown): { message: string; detail?: string } {
  if (err instanceof FlowApiError) {
    const head = err.status ? `${err.code} (HTTP ${err.status})` : err.code;
    return { message: `${head}: ${err.message}`, detail: err.detail ?? err.stack };
  }
  if (err instanceof Error) return { message: err.message, detail: err.stack };
  return { message: String(err) };
}

/** The one CANCELLED error the stack throws — cards/terminal treat it as a calm state, not a failure. */
export function cancelledError(detail?: string): FlowApiError {
  return new FlowApiError("Cancelled.", { code: "CANCELLED", detail });
}

/**
 * True for anything that means "the owner stopped this": our CANCELLED error,
 * the DOM AbortError a fetch throws when its signal aborts, or any duck-typed
 * error with code CANCELLED. Callers check this BEFORE wrapping into NETWORK.
 */
export function isCancellation(err: unknown): boolean {
  if (err instanceof FlowApiError) return err.code === "CANCELLED";
  if (typeof err === "object" && err !== null) {
    const e = err as { name?: unknown; code?: unknown };
    return e.name === "AbortError" || e.code === "CANCELLED";
  }
  return false;
}
