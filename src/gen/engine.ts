/**
 * THE ENGINE SEAM — now a real one. `generateImage()` / `generateVideo()`
 * keep their names and results, but every call now runs as a JOB:
 *
 *   caller (genFeature) ──▶ engine ──▶ jobQueue (priority + concurrency)
 *                                          │
 *                                          ▼ transport (the mode switch)
 *                          "placeholder" → local painters   (default, free)
 *                          "flow"        → Google Flow API  (flow/flowClient)
 *
 * Callers receive real lifecycle phases through `onStatus`
 * (queued → generating → ready/failed) and a rejection carries a
 * card-ready message; the queue has already error-logged the full detail.
 * While flowConfig.testMode is on, everything sent over the wire is forced
 * to veo-3.1-lite at low priority (see flow/flowConfig.ts).
 */
import type { Aspect, ModelId, VideoModelId, VideoMode } from "../types";
import { ASPECT_RENDER } from "./models";
import { submitJob } from "./jobQueue";
import { placeholderTransport } from "./placeholder";
import { flowTransport } from "./flow/flowClient";
import { getFlowConfig } from "./flow/flowConfig";
import type { FlowTransport, JobPhase, JobPriority } from "./flow/flowTypes";
import { term } from "../terminal/terminalStore";
import type { EventCtx } from "../kernel/protocol/events";

export type EngineMode = "placeholder" | "flow";

/**
 * Which engine runs by default:
 *   • in the app (a window exists): "flow" — the FlowPilot integration is
 *     LIVE out of the box; a stored toggle choice wins if present.
 *   • headless (tests / node): "placeholder" — the zero-credit painters.
 * This is deliberate: the placeholder silently answering real Run clicks is
 * exactly the "why did I get the fake video?" trap. If FlowPilot isn't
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
}

/** One honest sentence about where pixels come from right now. */
export function engineBanner(): string {
  return mode === "flow"
    ? `engine: FlowPilot @ ${getFlowConfig().baseUrl} — Run clicks submit real Google Flow jobs`
    : "engine: LOCAL PLACEHOLDER — Run clicks paint fake gradients, no FlowPilot call is made (toggle in the Terminal header)";
}

function transport(): FlowTransport {
  return mode === "flow" ? flowTransport : placeholderTransport;
}

export interface GenerateRequest {
  prompt: string;
  model: ModelId;
  aspect: Aspect;
  seed: number;
  /** local queue lane; the wire priority is decided by flowConfig */
  priority?: JobPriority;
  /** short label for terminal lines, e.g. `image "hero shot" 2/3` */
  label?: string;
  /** lifecycle reporter — drives the card's queued/generating states */
  onStatus?: (phase: JobPhase) => void;
  /** correlation ids for the queue narration (Phase 3); additive, optional */
  ctx?: EventCtx;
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
  term.debug("gen", `${label} → ${mode === "flow" ? "FlowPilot" : "placeholder painter (no FlowPilot call)"}`, undefined, req.ctx);
  return submitJob<GenerateResult>({
    label,
    priority: req.priority,
    onPhase: req.onStatus,
    ctx: req.ctx,
    run: (jctx) =>
      transport().generateImage(
        { prompt: req.prompt, model: req.model, aspect: req.aspect, width: w, height: h, seed: req.seed, priority: req.priority ?? "normal" },
        { signal: jctx.signal, progress: jctx.progress },
      ),
  });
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
  term.debug("gen", `${label} → ${mode === "flow" ? "FlowPilot" : "placeholder painter (no FlowPilot call)"}`, undefined, req.ctx);
  return submitJob<GenerateVideoResult>({
    label,
    priority: req.priority,
    onPhase: req.onStatus,
    ctx: req.ctx,
    run: (jctx) =>
      transport().generateVideo(
        { prompt: req.prompt, model: req.model, aspect, subMode: req.mode ?? "frames", width: w, height: h, durationSec: req.durationSec, seed: req.seed, priority: req.priority ?? "normal" },
        { signal: jctx.signal, progress: jctx.progress },
      ),
  });
}
