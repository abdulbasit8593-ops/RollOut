/**
 * THE ENGINE SEAM — now a real one. `generateImage()` / `generateVideo()`
 * keep their names and results, but every call now runs as a JOB:
 *
 *   caller (genFeature) ──▶ engine ──▶ jobQueue (priority + concurrency)
 *                                          │
 *                                          ▼ transport (the mode switch)
 *                          "placeholder" → local painters   (default, free)
 *                          "flow"        → the registered provider's transport
 *
 * Callers receive real lifecycle phases through `onStatus`
 * (queued → generating → ready/failed/cancelled) and a rejection carries a
 * card-ready message; the queue has already error-logged the full detail.
 * Since Phase 4 every job is also a kernel RunRecord (src/kernel/runs) with a
 * working `cancel` — see openRun() below.
 * While the provider's test mode is on, everything sent over the wire is forced
 * to its cheap tier at low priority (the provider's config decides).
 */
import type { Aspect, ModelId, VideoModelId, VideoMode } from "../../types";
import { ASPECT_RENDER } from "../../plugins/gen-kit/catalog";
import { submitJob } from "./jobQueue";
import { placeholderTransport } from "./placeholder";
import { getProviderTransport, listGenerationProviders } from "./registry";
import { GenApiError, cancelledError, errorParts, isCancellation, type GenBatchOutcome, type GenBatchRequest, type GenRef, type GenTransport as FlowTransport, type JobPhase, type JobPriority, type TransportCtx } from "./transport";
import { term } from "../terminal/store";
import type { EventCtx } from "../../kernel/protocol/events";
import { attachCancel, createRun, progress as runProgress, safeTransition } from "../../kernel/runs/runRegistry";
import { eventHub } from "../../kernel/events/hub";

export type EngineMode = "placeholder" | "flow";

/**
 * Which engine runs by default:
 *   • in the app (a window exists): "flow" — the provider integration is
 *     LIVE out of the box; a stored toggle choice wins if present.
 *   • headless (tests / node): "placeholder" — the zero-credit painters.
 * This is deliberate: the placeholder silently answering real Run clicks is
 * exactly the "why did I get the fake video?" trap. If the provider isn't
 * running you now get a loud NETWORK-failed card + terminal checklist, not
 * a convincing fake.
 */
export function resolveDefaultMode(): EngineMode {
  if (typeof window === "undefined") return "placeholder";
  try {
    const stored = localStorage.getItem("bcv:engine-mode");
    if (stored === "flow" || stored === "placeholder") return stored;
  } catch {
    /* ignore */
  }
  return "flow";
}

let mode: EngineMode = resolveDefaultMode();

export function getEngineMode(): EngineMode {
  return mode;
}

export function setEngineMode(next: EngineMode): void {
  if (next === mode) return;
  mode = next;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("bcv:engine-mode", next);
  } catch {
    /* ignore */
  }
  term.info("gen", engineBanner());
  eventHub.emit("engine.modeChanged", { mode: next }); // the shared EngineChip and system.status re-read from this (Phase 4, F7)
}

/** One honest sentence about where pixels come from right now. */
export function engineBanner(): string {
  if (mode !== "flow") return "engine: LOCAL PLACEHOLDER — Run clicks paint fake gradients, no provider is called (switch it in Settings)";
  const p = listGenerationProviders()[0];
  return p ? `engine: ${p.label} — Run clicks submit real generation jobs` : "engine: flow mode with NO provider registered — Run clicks will fail until a provider plugin is enabled";
}

/** FP1-1: the engine's last static provider import died — mode "flow" resolves
 *  the (single) registered provider's transport from the kit registry. */
function transport(): FlowTransport {
  if (mode !== "flow") return placeholderTransport;
  const p = listGenerationProviders()[0];
  const t = p && getProviderTransport(p.id);
  if (!t) {
    throw new GenApiError("No generation provider is registered.", {
      code: "NOT_CONFIGURED",
      detail: "Flow mode needs a generation-provider plugin to be enabled — check Settings → Plugins.",
    });
  }
  return t;
}

/**
 * Phase 4: every job is a RunRecord the kernel tracks. The engine owns the
 * AbortController (the queue only observes its signal — F1), attaches
 * `cancel` to the record, moves it running/done/failed/cancelled, and stamps
 * `runId` into the correlation ctx so every queue line reads `run=…`.
 */
function openRun(kind: "gen.image" | "gen.video", label: string, ctx: EventCtx | undefined, extras?: { runKey?: string; onRun?: (runId: string) => void }) {
  // the verb the result cards' status plate reads while it runs ("Generating", as the cards said before the node shell)
  const run = createRun({ kind, label, nodeId: ctx?.nodeId, canvasId: ctx?.canvasId, projectId: ctx?.projectId, commandId: ctx?.commandId, pluginId: ctx?.pluginId, runKey: extras?.runKey, verb: "Generating" });
  const ctrl = new AbortController();
  attachCancel(run.runId, () => ctrl.abort());
  // Phase 12 provenance: the ONLY moment the runId can reach the card — cards
  // are inserted before any run exists, so the caller stamps it via this hook.
  try {
    extras?.onRun?.(run.runId);
  } catch {
    /* a stamping failure must never sink the generation */
  }
  const runCtx: EventCtx = { ...ctx, runId: run.runId };
  // only the "generating" phase moves the run here; the settle transitions (done/failed/cancelled) live in track()
  const onPhase = (onStatus: ((p: JobPhase) => void) | undefined) => (phase: JobPhase) => {
    if (phase === "generating") safeTransition(run.runId, "running");
    onStatus?.(phase);
  };
  const track = async <T>(job: Promise<T>): Promise<T> => {
    try {
      const result = await job;
      safeTransition(run.runId, "done");
      return result;
    } catch (err) {
      // the queue already folded "aborted" into the rejection, so the card, the terminal and the run agree on ONE predicate
      if (isCancellation(err)) safeTransition(run.runId, "cancelled");
      else safeTransition(run.runId, "failed", err);
      throw err;
    }
  };
  return { runId: run.runId, signal: ctrl.signal, runCtx, onPhase, track, onProgress: (pct?: number, note?: string) => runProgress(run.runId, pct, note) };
}

export interface GenerateRequest {
  prompt: string;
  model: ModelId;
  aspect: Aspect;
  seed: number;
  /** local queue lane; the wire priority is the provider's business */
  priority?: JobPriority;
  /** short label for terminal lines, e.g. `image "hero shot" 2/3` */
  label?: string;
  /** lifecycle reporter — drives the card's queued/generating states */
  onStatus?: (phase: JobPhase) => void;
  /** correlation ids for the queue narration (Phase 3); additive, optional */
  ctx?: EventCtx;
  /** Phase 12: the duplicate-request fingerprint, stored on the RunRecord */
  runKey?: string;
  /** Phase 12: called with the fresh runId so the caller can stamp its card */
  onRun?: (runId: string) => void;
}

export interface GenerateResult {
  blob: Blob;
  width: number;
  height: number;
  avgColor: string;
}

export async function generateImage(req: GenerateRequest): Promise<GenerateResult> {
  const { w, h } = ASPECT_RENDER[req.aspect];
  const label = req.label ?? `image "${req.prompt.slice(0, 32)}"`;
  const r = openRun("gen.image", label, req.ctx, { runKey: req.runKey, onRun: req.onRun });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  return r.track(submitJob<GenerateResult>({
    label,
    priority: req.priority,
    onPhase: r.onPhase(req.onStatus),
    onProgress: r.onProgress,
    ctx: r.runCtx,
    signal: r.signal,
    run: (jctx) =>
      transport().generateImage(
        { prompt: req.prompt, model: req.model, aspect: req.aspect, width: w, height: h, seed: req.seed, priority: req.priority ?? "normal" },
        { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx },
      ),
  }));
}

/* ------------------------------- video seam ------------------------------- */

export interface GenerateVideoRequest {
  aspect?: Aspect;
  prompt: string;
  model: VideoModelId;
  /** Flow frames vs ingredients sub-mode (defaults to frames on the wire) */
  mode?: VideoMode;
  durationSec: number;
  seed: number;
  priority?: JobPriority;
  label?: string;
  onStatus?: (phase: JobPhase) => void;
  /** correlation ids for the queue narration (Phase 3); additive, optional */
  ctx?: EventCtx;
  /** Phase 12: the duplicate-request fingerprint, stored on the RunRecord */
  runKey?: string;
  /** Phase 12: called with the fresh runId so the caller can stamp its card */
  onRun?: (runId: string) => void;
}

export interface GenerateVideoResult {
  /** the clip (webm placeholder locally; whatever the Flow API returns live) */
  blob: Blob;
  poster: Blob;
  width: number;
  height: number;
  avgColor: string;
}

export async function generateVideo(req: GenerateVideoRequest): Promise<GenerateVideoResult> {
  const aspect = req.aspect ?? "9:16";
  const { w, h } = ASPECT_RENDER[aspect];
  const label = req.label ?? `video "${req.prompt.slice(0, 32)}"`;
  const r = openRun("gen.video", label, req.ctx, { runKey: req.runKey, onRun: req.onRun });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  return r.track(submitJob<GenerateVideoResult>({
    label,
    priority: req.priority,
    onPhase: r.onPhase(req.onStatus),
    onProgress: r.onProgress,
    ctx: r.runCtx,
    signal: r.signal,
    run: (jctx) =>
      transport().generateVideo(
        { prompt: req.prompt, model: req.model, aspect, subMode: req.mode ?? "frames", width: w, height: h, durationSec: req.durationSec, seed: req.seed, priority: req.priority ?? "normal" },
        { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx },
      ),
  }));
}

/* ------------------------------- the batch seam ---------------------------- */

/**
 * ONE Run click = ONE job = ONE provider request, whatever the quantity. A
 * "×4" asks the provider for four results in a single request (the reference provider's
 * batch row) and the outcome has four slots; the cards are filled from those
 * slots. A transport without `generateBatch` (the placeholder painter) gets
 * its N single calls INSIDE the one job, so the queue, the run and the cancel
 * behave the same either way.
 */
export interface GenerateBatchRequest extends GenerateRequest {
  count: number;
  refs?: GenRef[];
  /** the Run click's id — the provider's idempotency key */
  batchId?: string;
}

export interface GenerateVideoBatchRequest extends GenerateVideoRequest {
  count: number;
  refs?: GenRef[];
  frames?: { first?: GenRef; last?: GenRef };
  batchId?: string;
}

async function batchVia(t: FlowTransport, breq: GenBatchRequest, tctx: TransportCtx): Promise<GenBatchOutcome> {
  if (t.generateBatch) return t.generateBatch(breq, tctx);
  const calls = Array.from({ length: breq.count }, (_, i) =>
    breq.kind === "image" ? t.generateImage({ ...breq.req, seed: breq.req.seed + i * 977 }, tctx) : t.generateVideo({ ...breq.req, seed: breq.req.seed + i * 977 }, tctx),
  );
  const settled = await Promise.allSettled(calls);
  if (tctx.signal?.aborted || (settled.length > 0 && settled.every((s) => s.status === "rejected" && isCancellation(s.reason)))) throw cancelledError("the batch was cancelled");
  return { items: settled.map((s) => (s.status === "fulfilled" ? { ok: true as const, result: s.value } : { ok: false as const, error: errorParts(s.reason).message })) };
}

export async function generateImageBatch(req: GenerateBatchRequest): Promise<GenBatchOutcome> {
  const { w, h } = ASPECT_RENDER[req.aspect];
  const label = req.label ?? `image ×${req.count} "${req.prompt.slice(0, 32)}"`;
  const r = openRun("gen.image", label, req.ctx, { runKey: req.runKey, onRun: req.onRun });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider (one request)" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  return r.track(
    submitJob<GenBatchOutcome>({
      label,
      priority: req.priority,
      onPhase: r.onPhase(req.onStatus),
      onProgress: r.onProgress,
      ctx: r.runCtx,
      signal: r.signal,
      run: (jctx) =>
        batchVia(
          transport(),
          { kind: "image", count: req.count, req: { prompt: req.prompt, model: req.model, aspect: req.aspect, width: w, height: h, seed: req.seed, priority: req.priority ?? "normal", refs: req.refs ?? [], requestKey: req.batchId } },
          { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx },
        ),
    }),
  );
}

export async function generateVideoBatch(req: GenerateVideoBatchRequest): Promise<GenBatchOutcome> {
  const aspect = req.aspect ?? "9:16";
  const { w, h } = ASPECT_RENDER[aspect];
  const label = req.label ?? `video ×${req.count} "${req.prompt.slice(0, 32)}"`;
  const r = openRun("gen.video", label, req.ctx, { runKey: req.runKey, onRun: req.onRun });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider (one request)" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  return r.track(
    submitJob<GenBatchOutcome>({
      label,
      priority: req.priority,
      onPhase: r.onPhase(req.onStatus),
      onProgress: r.onProgress,
      ctx: r.runCtx,
      signal: r.signal,
      run: (jctx) =>
        batchVia(
          transport(),
          {
            kind: "video",
            count: req.count,
            req: { prompt: req.prompt, model: req.model, aspect, subMode: req.mode ?? "frames", width: w, height: h, durationSec: req.durationSec, seed: req.seed, priority: req.priority ?? "normal", refs: req.refs ?? [], frames: req.frames, requestKey: req.batchId },
          },
          { signal: jctx.signal, progress: jctx.progress, ctx: jctx.ctx },
        ),
    }),
  );
}
