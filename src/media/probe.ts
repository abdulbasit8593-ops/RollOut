/**
 * Probing happens entirely inside the webview: an offscreen <video> (or
 * Image) gives us duration + dimensions, and a canvas grab gives us the
 * poster JPEG and an average color for the zoomed-out LOD rectangles.
 * No ffmpeg, no sidecar — WebView2's own decoders do the work.
 *
 * FP2-0 (thumbnail quality): posters used to be 340 px JPEGs at quality 0.72
 * drawn in one pass — a 9:16 clip became a 191 px image that every card,
 * pane and canvas zoom then stretched. Now the longest edge is POSTER_MAX
 * (1280 px), the downscale halves step by step with high-quality smoothing,
 * the encode is quality 0.9, the frame grab retries once past a black
 * lead-in, and a cross-origin source only asks for CORS when it needs to
 * (`crossOriginFor`) — a tainted 1×1 readback used to throw and lose the
 * poster entirely.
 */
import { acquireVideoSlot } from "../kernel/media/videoSlots";
import type { AssetKind } from "../types";
import { crossOriginFor } from "./grade/renderer";

export interface ProbeResult {
  durationSec?: number;
  width: number;
  height: number;
  poster: Blob;
  avgColor: string;
}

/** longest edge of the poster, in px — enough for a card at 2× DPR or a zoomed canvas without stretching */
export const POSTER_MAX = 1280;
export const POSTER_QUALITY = 0.9;
const NEAR_BLACK = 18;

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** the poster's size for a source: never upscaled, longest edge capped at POSTER_MAX (pure — tested) */
export function posterSize(w: number, h: number, max = POSTER_MAX): [number, number] {
  const scale = Math.min(1, max / Math.max(1, w, h));
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

/** draw `source` (w × h) into a canvas of cw × ch, halving in steps so a large reduction keeps its detail */
function drawScaled(source: CanvasImageSource, w: number, h: number, cw: number, ch: number): HTMLCanvasElement {
  let src: CanvasImageSource = source;
  let sw = w;
  let sh = h;
  while (sw / 2 >= cw && sh / 2 >= ch) {
    const step = document.createElement("canvas");
    step.width = Math.round(sw / 2);
    step.height = Math.round(sh / 2);
    const sctx = step.getContext("2d");
    if (!sctx) break;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(src, 0, 0, step.width, step.height);
    src = step;
    sw = step.width;
    sh = step.height;
  }
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, cw, ch);
  return canvas;
}

function averageColor(canvas: HTMLCanvasElement): { avgColor: string; dark: boolean } {
  try {
    const one = document.createElement("canvas");
    one.width = 1;
    one.height = 1;
    const octx = one.getContext("2d")!;
    octx.drawImage(canvas, 0, 0, 1, 1);
    const [r, g, b] = octx.getImageData(0, 0, 1, 1).data;
    return { avgColor: `rgb(${r}, ${g}, ${b})`, dark: r < NEAR_BLACK && g < NEAR_BLACK && b < NEAR_BLACK };
  } catch {
    return { avgColor: "rgb(58, 58, 58)", dark: false }; // a tainted canvas (a foreign origin without CORS) must never cost the poster
  }
}

function drawPoster(source: CanvasImageSource, w: number, h: number): { poster: Promise<Blob>; avgColor: string; dark: boolean } {
  const [cw, ch] = posterSize(w, h);
  const canvas = drawScaled(source, w, h, cw, ch);
  const { avgColor, dark } = averageColor(canvas);
  const poster = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("poster encode failed"))), "image/jpeg", POSTER_QUALITY);
  });
  return { poster, avgColor, dark };
}

async function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  await withTimeout(
    new Promise<void>((resolve, reject) => {
      video.onseeked = () => resolve();
      video.onerror = () => reject(new Error("seek failed"));
      video.currentTime = t;
    }),
    20_000,
    "video seek",
  );
}

async function probeVideo(src: string): Promise<ProbeResult> {
  const releaseSlot = acquireVideoSlot("probe"); // rule 6: an offscreen decoder is still a decoder
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const co = crossOriginFor(src);
  if (co) video.crossOrigin = co;
  try {
    video.src = src;
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error("video failed to load (unsupported codec or unreadable file)"));
      }),
      20_000,
      "video metadata",
    );
    const durationSec = isFinite(video.duration) ? video.duration : undefined;
    // Grab the frame at 1s in (or 10% for very short clips); a black lead-in gets one more try at a quarter of the clip.
    const t = Math.min(1, (durationSec ?? 1) * 0.1);
    await seekTo(video, t);
    const w = video.videoWidth || 320;
    const h = video.videoHeight || 180;
    let drawn = drawPoster(video, w, h);
    if (drawn.dark && durationSec && durationSec > 2) {
      await seekTo(video, durationSec * 0.25);
      const again = drawPoster(video, w, h);
      if (!again.dark) drawn = again;
    }
    return { durationSec, width: w, height: h, poster: await drawn.poster, avgColor: drawn.avgColor };
  } finally {
    video.removeAttribute("src");
    video.load(); // release the decoder
    releaseSlot();
  }
}

async function probeImage(src: string): Promise<ProbeResult> {
  const img = new Image();
  const co = crossOriginFor(src);
  if (co) img.crossOrigin = co;
  img.src = src;
  await withTimeout(img.decode(), 20_000, "image decode");
  const w = img.naturalWidth || 320;
  const h = img.naturalHeight || 320;
  const { poster, avgColor } = drawPoster(img, w, h);
  return { width: w, height: h, poster: await poster, avgColor };
}

export function probeAndPoster(src: string, kind: AssetKind): Promise<ProbeResult> {
  return kind === "video" ? probeVideo(src) : probeImage(src);
}
