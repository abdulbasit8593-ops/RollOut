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
 * Every job is also a kernel RunRecord (src/kernel/runs) with a working
 * `cancel` — see openRun() below. A batch run names EVERY card it fills
 * (`target.nodeIds`) and the canvas they live on (captured at the Run click),
 * waits in the "gen" lane and reads "Generating" while it works; the caller's
 * `settle` writes the cards' outcome BEFORE the run leaves the registry, so a
 * card always has a live run or its lastRun (the node status standard S6).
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
import { attachCancel, createRun, progress as runProgress, runRegistry, safeTransition } from "../../kernel/runs/runRegistry";
import { noteGeneratorRun } from "./genRuns";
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

/**
 * The transport a request goes through: the placeholder painter while the engine is in placeholder mode (it wins over
 * every provider — nothing is sent), else the named provider's transport, by default the ACTIVE provider's (the first
 * registered — the canvas generators never name one; a plan names its own, the replay provider for instance).
 * NOT_CONFIGURED when flow mode finds no such provider.
 */
export function transportFor(providerId?: string): FlowTransport {
  if (mode !== "flow") return placeholderTransport;
  const id = providerId ?? listGenerationProviders()[0]?.id;
  const t = id !== undefined ? getProviderTransport(id) : undefined;
  if (!t) {
    throw new GenApiError(providerId !== undefined ? `The generation provider "${providerId}" is not registered.` : "No generation provider is registered.", {
      code: "NOT_CONFIGURED",
      detail: "Flow mode needs a generation-provider plugin to be enabled — check Settings → Plugins.",
    });
  }
  return t;
}

/**
 * The transport a job goes through, decided when the job is CREATED (the Run click, priced at that moment) — never when
 * its queue slot opens: a job made in placeholder mode stays placeholder even if the engine is switched to the provider
 * while it waits (the spend gate priced it as nothing sent). A NOT_CONFIGURED answer is kept and thrown inside the job,
 * so the run fails and its cards settle as before.
 */
function transportNow(): () => FlowTransport {
  try {
    const t = transportFor();
    return () => t;
  } catch (err) {
    return () => {
      throw err;
    };
  }
}

/** How a run ended, handed to the caller's `settle` before the run leaves the registry. */
export type GenRunEnd<T> = { runId: string; ok: true; value: T } | { runId: string; ok: false; error: unknown; cancelled: boolean };

/** Who a run works for (the node status standard S6): the cards it fills and where they live. */
export interface GenRunTarget {
  /** EVERY card whose live status this run is (a xN batch = its N fresh result cards; never the generator) */
  nodeIds?: readonly string[];
  /** the canvas the cards live on, captured at the Run click (required with nodeIds) */
  canvasId?: string;
  /** the queue the run waits in ("N ahead" on a queued card); default "gen" */
  lane?: string;
  /** the running word the cards show; default "Generating" */
  verb?: string;
  /** the generator the run works for — its "2 running" chip (genRuns.ts) counts it */
  generatorId?: string;
}

/** a settle never sinks the run: its failure is a Terminal line and the run still ends */
async function settleQuietly<T>(settle: ((end: GenRunEnd<T>) => Promise<void>) | undefined, end: GenRunEnd<T>, ctx: EventCtx): Promise<void> {
  if (!settle) return;
  try {
    await settle(end);
  } catch (err) {
    term.warn("gen", `the run's cards could not be settled: ${errorParts(err).message}`, undefined, ctx);
  }
}

/**
 * Every job is a RunRecord the kernel tracks. The engine owns the
 * AbortController (the queue only observes its signal — F1), attaches
 * `cancel` to the record, starts it when the queue gives it a slot, and
 * stamps `runId` into the correlation ctx so every queue line reads `run=…`.
 * The terminal move waits for the caller's `settle`: the cards' lastRun is
 * written first (the executor host's order).
 */
function openRun(kind: "gen.image" | "gen.video", label: string, ctx: EventCtx | undefined, extras: GenRunTarget & { runKey?: string }) {
  const nodeIds = extras.nodeIds ?? [];
  const run = createRun({
    kind,
    label,
    nodeIds,
    ...(nodeIds.length ? { nodeId: nodeIds[0] } : {}),
    canvasId: extras.canvasId ?? ctx?.canvasId,
    projectId: ctx?.projectId,
    commandId: ctx?.commandId,
    pluginId: ctx?.pluginId,
    runKey: extras.runKey,
    lane: extras.lane ?? "gen",
    verb: extras.verb ?? "Generating",
  });
  const ctrl = new AbortController();
  attachCancel(run.runId, () => ctrl.abort());
  if (extras.generatorId) noteGeneratorRun(run.runId, extras.generatorId); // the generator's "2 running" chip (a generator is never the run's node)
  const runCtx: EventCtx = { ...ctx, runId: run.runId };
  // only the "generating" phase starts the run here (its queue slot opened); the terminal moves live in track()
  const onPhase = (onStatus: ((p: JobPhase) => void) | undefined) => (phase: JobPhase) => {
    if (phase === "generating") runRegistry.started(run.runId);
    onStatus?.(phase);
  };
  const track = async <T>(job: Promise<T>, settle?: (end: GenRunEnd<T>) => Promise<void>): Promise<T> => {
    let value: T;
    try {
      value = await job;
    } catch (err) {
      // the queue already folded "aborted" into the rejection, so the card, the terminal and the run agree on ONE predicate
      const cancelled = isCancellation(err);
      await settleQuietly(settle, { runId: run.runId, ok: false, error: err, cancelled }, runCtx);
      if (cancelled) safeTransition(run.runId, "cancelled");
      else safeTransition(run.runId, "failed", err);
      throw err;
    }
    await settleQuietly(settle, { runId: run.runId, ok: true, value }, runCtx);
    safeTransition(run.runId, "done");
    return value;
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
  /** the cards the run fills and their canvas (absent = a run about no card) */
  target?: GenRunTarget;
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
  const r = openRun("gen.image", label, req.ctx, { ...req.target, runKey: req.runKey });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  const transport = transportNow(); // decided now, not when the slot opens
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
  /** the cards the run fills and their canvas (absent = a run about no card) */
  target?: GenRunTarget;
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
  const r = openRun("gen.video", label, req.ctx, { ...req.target, runKey: req.runKey });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  const transport = transportNow(); // decided now, not when the slot opens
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
  /** writes the cards' outcome (media + lastRun) — awaited BEFORE the run's terminal move */
  settle?: (end: GenRunEnd<GenBatchOutcome>) => Promise<void>;
}

export interface GenerateVideoBatchRequest extends GenerateVideoRequest {
  count: number;
  refs?: GenRef[];
  frames?: { first?: GenRef; last?: GenRef };
  batchId?: string;
  /** writes the cards' outcome (media + lastRun) — awaited BEFORE the run's terminal move */
  settle?: (end: GenRunEnd<GenBatchOutcome>) => Promise<void>;
}

/** N results through ONE transport call when the transport batches; otherwise N single calls inside the caller's one job
 *  (the placeholder painter) — the plan's generate shares it with the canvas's batches. */
export async function batchVia(t: FlowTransport, breq: GenBatchRequest, tctx: TransportCtx): Promise<GenBatchOutcome> {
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
  const r = openRun("gen.image", label, req.ctx, { ...req.target, runKey: req.runKey });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider (one request)" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  const transport = transportNow(); // decided at the Run click, not when the slot opens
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
    req.settle,
  );
}

export async function generateVideoBatch(req: GenerateVideoBatchRequest): Promise<GenBatchOutcome> {
  const aspect = req.aspect ?? "9:16";
  const { w, h } = ASPECT_RENDER[aspect];
  const label = req.label ?? `video ×${req.count} "${req.prompt.slice(0, 32)}"`;
  const r = openRun("gen.video", label, req.ctx, { ...req.target, runKey: req.runKey });
  term.debug("gen", `${label} → ${mode === "flow" ? "the provider (one request)" : "placeholder painter (no provider call)"}`, undefined, r.runCtx);
  const transport = transportNow(); // decided at the Run click, not when the slot opens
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
    req.settle,
  );
}
