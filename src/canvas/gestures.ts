/**
 * Canvas gestures — the PURE half (2026-09-16, "copy Figma's controls").
 *
 * The rules, in words:
 *   - a scroll is a PAN (two fingers on a trackpad, the wheel on a mouse in
 *     trackpad mode); Shift turns a one-axis wheel sideways;
 *   - Ctrl / Cmd + scroll and a PINCH are a ZOOM about the cursor — Chromium
 *     and WebView2 deliver a trackpad pinch as a wheel event with ctrlKey set
 *     and small fractional deltas, a mouse notch is a whole ±100 / ±120;
 *   - in "mouse" mode (Settings → Canvas navigation) the plain wheel zooms,
 *     as it did before — some people want that, Figma does not do it.
 *
 * The zoom is SMOOTHED by time, not by frames: the viewport eases toward its
 * target with `1 − e^(−dt/τ)` per frame, so a 30 Hz laptop and a 120 Hz
 * desktop draw the same curve over the same milliseconds (the user asked for
 * the same feeling on every machine — a per-frame lerp would be twice as
 * fast at 120 Hz). Settings → Canvas navigation can switch the smoothing off
 * (`kernel.smoothZoom`) and pick the zoom speed (`kernel.zoomSpeed`).
 *
 * Nothing here touches the DOM — tests/gestures.test.ts pins every rule.
 */
import type { CanvasInputMode } from "./canvasInput";

export type ZoomSpeed = "slow" | "normal" | "fast";
export const ZOOM_SPEEDS: ZoomSpeed[] = ["slow", "normal", "fast"];
export const SMOOTH_ZOOM_KEY = "smoothZoom";
export const ZOOM_SPEED_KEY = "zoomSpeed";

/** the canvas's zoom range — Figma allows 2 %…25 600 %; posters are 1280 px, so 4× is where cards stop looking sharp */
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
/** one wheel notch, one `+` / `-` press: ×1.2 (React Flow's own step) */
export const ZOOM_STEP = 1.2;
/** the smoothing time constant: ~70 ms reaches 63 % of the way, ~200 ms feels settled */
export const SMOOTH_TAU_MS = 70;

const SPEED: Record<ZoomSpeed, number> = { slow: 0.6, normal: 1, fast: 1.6 };

export interface WheelInput {
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export type GestureIntent = { kind: "zoom"; factor: number; source: "pinch" | "wheel" } | { kind: "pan"; dx: number; dy: number } | null;

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** pixel deltas whatever the event's mode (Firefox reports lines / pages), capped so one odd event cannot jump the view */
export function normalizeDelta(e: WheelInput): { dx: number; dy: number } {
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
  const cap = (v: number) => Math.max(-400, Math.min(400, v * unit));
  return { dx: cap(e.deltaX), dy: cap(e.deltaY) };
}

/** a mouse wheel notch: line / page mode, or a whole number of at least 40 px on Y alone (a pinch is small and fractional) */
export function looksLikeNotch(e: WheelInput): boolean {
  if (e.deltaMode !== 0) return true;
  return e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40;
}

/** the zoom multiplier one wheel / pinch event asks for */
export function zoomFactorForWheel(e: WheelInput, speed: ZoomSpeed = "normal"): number {
  const s = SPEED[speed];
  const { dy } = normalizeDelta(e);
  if (dy === 0) return 1;
  if (looksLikeNotch(e)) {
    // ±100 / ±120 per notch → about one ZOOM_STEP; a fast spin stacks up to three
    const notches = Math.min(3, Math.abs(dy) / 100) * s;
    return Math.pow(ZOOM_STEP, -Math.sign(dy) * notches);
  }
  // a pinch: the browser's ctrl+wheel carries the scale change in roughly percent units
  return Math.exp(-dy * 0.01 * s);
}

/** what a wheel event means on this device: a zoom about the cursor, a pan, or nothing */
export function wheelIntent(e: WheelInput, mode: CanvasInputMode, speed: ZoomSpeed = "normal"): GestureIntent {
  const { dx, dy } = normalizeDelta(e);
  if (dx === 0 && dy === 0) return null;
  if (e.ctrlKey || e.metaKey) return { kind: "zoom", factor: zoomFactorForWheel(e, speed), source: looksLikeNotch(e) ? "wheel" : "pinch" };
  if (mode === "mouse" && !e.shiftKey) return { kind: "zoom", factor: zoomFactorForWheel(e, speed), source: "wheel" };
  // a scroll pans; Shift turns a one-axis wheel sideways (macOS swaps the axes itself, Windows leaves it to the page)
  if (e.shiftKey && dx === 0) return { kind: "pan", dx: dy, dy: 0 };
  return { kind: "pan", dx, dy };
}

export function clampZoom(k: number, min = MIN_ZOOM, max = MAX_ZOOM): number {
  return Math.max(min, Math.min(max, k));
}

/** zoom by a factor keeping the flow point under `at` (pane pixels) where it is */
export function zoomAround(vp: Viewport, factor: number, at: Point, min = MIN_ZOOM, max = MAX_ZOOM): Viewport {
  const k = clampZoom(vp.zoom * factor, min, max);
  const r = k / vp.zoom;
  return { zoom: k, x: at.x - (at.x - vp.x) * r, y: at.y - (at.y - vp.y) * r };
}

/** scroll by (dx, dy) pixels: the content follows the fingers, so the viewport moves the other way */
export function panBy(vp: Viewport, dx: number, dy: number): Viewport {
  return { ...vp, x: vp.x - dx, y: vp.y - dy };
}

/** the flow point under a pane pixel */
export function flowPointAt(vp: Viewport, at: Point): Point {
  return { x: (at.x - vp.x) / vp.zoom, y: (at.y - vp.y) / vp.zoom };
}

/** one time-based easing step: the fraction covered depends on the milliseconds, never on the frame count */
export function smoothStep(current: number, target: number, dtMs: number, tau = SMOOTH_TAU_MS): number {
  const a = 1 - Math.exp(-Math.min(Math.max(dtMs, 0), 100) / tau);
  return current + (target - current) * a;
}

/**
 * The viewport that eases: zoom requests move a TARGET, `step(dt)` moves the
 * shown viewport toward it (in log space, so ×2 and ×½ take the same time)
 * while the flow point under the anchor — the cursor of the last zoom — stays
 * put. Pans are instant (a finger's scroll must not lag) and carry the anchor
 * with them.
 */
export class ViewportSmoother {
  private cur: Viewport;
  private targetZoom: number;
  private anchor: Point = { x: 0, y: 0 };
  private anchorFlow: Point = { x: 0, y: 0 };
  private min: number;
  private max: number;

  constructor(vp: Viewport, min = MIN_ZOOM, max = MAX_ZOOM) {
    this.cur = { ...vp };
    this.targetZoom = vp.zoom;
    this.min = min;
    this.max = max;
    this.rebase({ x: 0, y: 0 });
  }

  /** the outside world moved the viewport (a drag, a fit): start from there */
  reset(vp: Viewport): void {
    this.cur = { ...vp };
    this.targetZoom = vp.zoom;
    this.rebase(this.anchor);
  }

  private rebase(at: Point): void {
    this.anchor = { ...at };
    this.anchorFlow = flowPointAt(this.cur, at);
  }

  get viewport(): Viewport {
    return this.cur;
  }

  get target(): number {
    return this.targetZoom;
  }

  zoomBy(factor: number, at: Point): void {
    this.rebase(at);
    this.targetZoom = clampZoom(this.targetZoom * factor, this.min, this.max);
  }

  panBy(dx: number, dy: number): void {
    this.cur = panBy(this.cur, dx, dy);
    this.anchor = { x: this.anchor.x - dx, y: this.anchor.y - dy };
  }

  settled(): boolean {
    return Math.abs(Math.log(this.targetZoom / this.cur.zoom)) < 0.0005;
  }

  /** advance by dt milliseconds (smooth) or jump to the target (not smooth); returns the viewport to show */
  step(dtMs: number, smooth: boolean): Viewport {
    let k = smooth ? Math.exp(smoothStep(Math.log(this.cur.zoom), Math.log(this.targetZoom), dtMs)) : this.targetZoom;
    if (!smooth || Math.abs(Math.log(this.targetZoom / k)) < 0.0005) k = this.targetZoom;
    this.cur = { zoom: k, x: this.anchor.x - this.anchorFlow.x * k, y: this.anchor.y - this.anchorFlow.y * k };
    return this.cur;
  }
}

export function parseZoomSpeed(v: unknown): ZoomSpeed {
  return v === "slow" || v === "fast" ? v : "normal";
}

/** the diagnostic sentence Settings shows for the last gesture (so a laptop whose pinch never arrives can be diagnosed) */
export function describeIntent(intent: GestureIntent, e: WheelInput, mode: CanvasInputMode): string {
  const d = normalizeDelta(e);
  const deltas = `dx ${d.dx.toFixed(1)}, dy ${d.dy.toFixed(1)}${e.ctrlKey ? ", ctrl" : ""}${e.shiftKey ? ", shift" : ""}`;
  if (!intent) return `empty wheel (${deltas})`;
  if (intent.kind === "zoom") return `${intent.source === "pinch" ? "pinch" : "wheel zoom"} ×${intent.factor.toFixed(3)} (${deltas}; ${mode})`;
  return `pan ${intent.dx.toFixed(0)}, ${intent.dy.toFixed(0)} (${deltas}; ${mode})`;
}
