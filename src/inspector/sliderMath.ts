/**
 * The slider's pure math (tested): a value ↔ track mapping (linear, or
 * logarithmic for ranges like playback speed where 0.5 / 1 / 2 / 4 must sit
 * evenly), magnetic snapping to marked points, step rounding without float
 * junk, and the zoom-around-the-cursor arithmetic the trim range uses.
 */

export type SliderScale = "linear" | "log";

export interface SliderRange {
  min: number;
  max: number;
  scale?: SliderScale;
}

/** the native range input runs 0…TRACK_MAX; values map onto it through the scale */
export const TRACK_MAX = 1000;

export function toTrack(value: number, r: SliderRange): number {
  const v = Math.min(r.max, Math.max(r.min, value));
  if (r.scale === "log" && r.min > 0) return (Math.log(v / r.min) / Math.log(r.max / r.min)) * TRACK_MAX;
  return ((v - r.min) / (r.max - r.min)) * TRACK_MAX;
}

export function fromTrack(track: number, r: SliderRange): number {
  const t = Math.min(TRACK_MAX, Math.max(0, track)) / TRACK_MAX;
  if (r.scale === "log" && r.min > 0) return r.min * Math.pow(r.max / r.min, t);
  return r.min + (r.max - r.min) * t;
}

/** how many decimals a step needs (0.1 → 1, 0.25 → 2, 1 → 0) */
export function decimalsOf(step: number): number {
  const s = String(step);
  const dot = s.indexOf(".");
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** round to the step's grid and strip float junk (0.30000000000000004 → 0.3) */
export function roundTo(value: number, step: number): number {
  return Number((Math.round(value / step) * step).toFixed(decimalsOf(step)));
}

/** the nearest snap point (in TRACK units) within `within` track units, else the value itself */
export function snapTrack(track: number, snaps: readonly number[], within: number): number {
  let best = track;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const s of snaps) {
    const d = Math.abs(s - track);
    if (d <= within && d < bestDist) {
      // strictly nearer wins; an exact tie keeps the earlier point
      bestDist = d;
      best = s;
    }
  }
  return best;
}

/**
 * Zoom the trim strip around the cursor: the time under the pointer stays
 * under the pointer. Returns the new scrollLeft for a strip whose width is
 * `viewWidth × nextZoom` (clamped by the caller's scroll container).
 */
export function zoomScrollLeft(scrollLeft: number, viewWidth: number, cursorX: number, zoom: number, nextZoom: number): number {
  const stripWidth = viewWidth * zoom;
  const frac = stripWidth > 0 ? (scrollLeft + cursorX) / stripWidth : 0;
  const nextStrip = viewWidth * nextZoom;
  return Math.max(0, Math.min(nextStrip - viewWidth, frac * nextStrip - cursorX));
}

/** keep the playhead in view: the scrollLeft that shows `px` (a strip x) with some lead room, or the current one when already visible */
export function followScrollLeft(scrollLeft: number, viewWidth: number, px: number): number {
  if (px >= scrollLeft && px <= scrollLeft + viewWidth) return scrollLeft;
  return Math.max(0, px - viewWidth * 0.3);
}
