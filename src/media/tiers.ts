/**
 * Picture tiers (the media standard R1): a card picture is never larger than
 * it needs to be. ONE pure function (`pictureTier`) chooses between
 *
 * - `color` — far zoom-out: the card is its average colour (the `<img>` stays
 *   mounted, hidden, so zooming back in re-uses the decoded picture);
 * - `thumb` — the 480 px `thumb:<sourceKey>` (every on-card still);
 * - `poster` — the 1280 poster, only when the card is drawn larger than
 *   1.5 × THUMB_EDGE device pixels (deep zoom, the Inspector, fullscreen).
 *
 * Both boundaries have hysteresis, and the zoom one is THE pair the canvas
 * level of detail shares (`isLowZoom`): enter below 0.25, leave above 0.32.
 * The caller passes the SETTLED zoom (never mid-gesture), so no boundary flips
 * during a pan or a pinch.
 */

export type PictureTier = "color" | "thumb" | "poster";

/** stored card thumbnail, long edge (px) */
export const THUMB_EDGE = 480;
export const THUMB_QUALITY = 0.8;
/** JPEG when the encoder returns anything else */
export const THUMB_TYPE = "image/webp";

/** the ONE hysteresis pair of the canvas: below COLOR_ENTER_ZOOM cards turn to colour; they come back above COLOR_LEAVE_ZOOM */
export const COLOR_ENTER_ZOOM = 0.25;
export const COLOR_LEAVE_ZOOM = 0.32;
/** × THUMB_EDGE device px (720): above it the card needs the 1280 poster */
export const POSTER_ENTER = 1.5;
/** × THUMB_EDGE (600): below it a poster-tier card goes back to its thumb */
export const POSTER_LEAVE = 1.25;

/** the zoom hysteresis both the picture tiers and the node shell's LOD read: low below 0.25, and it stays low up to 0.32 */
export function isLowZoom(zoom: number, wasLow: boolean): boolean {
  return wasLow ? zoom <= COLOR_LEAVE_ZOOM : zoom < COLOR_ENTER_ZOOM;
}

export interface UiScaleInfo {
  /** "webview" = Tauri setZoom (already inside devicePixelRatio), "css" = the CSS-zoom fallback, "none" = 100 % */
  mode: "webview" | "css" | "none";
  pct: number;
}

/** device px per CSS px: the DPR already contains the WebView zoom (Tauri setZoom); the CSS-zoom fallback does not */
export function pixelScale(dpr: number, ui: UiScaleInfo): number {
  return dpr * (ui.mode === "css" ? ui.pct / 100 : 1);
}

export interface TierInput {
  /** the card box's long edge in CSS px */
  cssLongEdge: number;
  /** the settled zoom (1 off the canvas) */
  zoom: number;
  pixelScale: number;
  /** the tier shown now (null on first mount) */
  prev: PictureTier | null;
}

export function pictureTier(i: TierInput): PictureTier {
  if (isLowZoom(i.zoom, i.prev === "color")) return "color";
  const need = i.cssLongEdge * i.zoom * i.pixelScale;
  const posterAbove = THUMB_EDGE * (i.prev === "poster" ? POSTER_LEAVE : POSTER_ENTER);
  return need > posterAbove ? "poster" : "thumb";
}

/** the thumbnail's size for a source: never upscaled, long edge capped at `edge` (the posterSize rule) */
export function thumbSize(w: number, h: number, edge = THUMB_EDGE): [number, number] {
  const scale = Math.min(1, edge / Math.max(1, w, h));
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}
