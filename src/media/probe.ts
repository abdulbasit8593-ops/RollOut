/**
 * Probing happens entirely inside the webview: an offscreen <video> (or
 * Image) gives us duration + dimensions, and a canvas grab gives us the
 * poster JPEG and an average color for the zoomed-out LOD rectangles.
 * No ffmpeg, no sidecar — WebView2's own decoders do the work.
 */
import { acquireVideoSlot } from "../kernel/media/videoSlots";
import type { AssetKind } from "../types";

export interface ProbeResult {
  durationSec?: number;
  width: number;
  height: number;
  poster: Blob;
  avgColor: string;
}

const POSTER_MAX = 340; // longest edge of the poster thumbnail, in px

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

function drawPoster(source: CanvasImageSource, w: number, h: number): { poster: Promise<Blob>; avgColor: string } {
  const scale = Math.min(1, POSTER_MAX / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  ctx.drawImage(source, 0, 0, cw, ch);

  // Average color: draw the poster onto a 1x1 canvas and read the pixel.
  const one = document.createElement("canvas");
  one.width = 1;
  one.height = 1;
  const octx = one.getContext("2d")!;
  octx.drawImage(canvas, 0, 0, 1, 1);
  const [r, g, b] = octx.getImageData(0, 0, 1, 1).data;
  const avgColor = `rgb(${r}, ${g}, ${b})`;

  const poster = new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("poster encode failed"))),
      "image/jpeg",
      0.72,
    );
  });
  return { poster, avgColor };
}

async function probeVideo(src: string): Promise<ProbeResult> {
  const releaseSlot = acquireVideoSlot("probe"); // rule 6: an offscreen decoder is still a decoder
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.crossOrigin = "anonymous";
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
    // Grab the frame at 1s in (or 10% for very short clips).
    const t = Math.min(1, (durationSec ?? 1) * 0.1);
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        video.onseeked = () => resolve();
        video.onerror = () => reject(new Error("seek failed"));
        video.currentTime = t;
      }),
      20_000,
      "video seek",
    );
    const w = video.videoWidth || 320;
    const h = video.videoHeight || 180;
    const { poster, avgColor } = drawPoster(video, w, h);
    return { durationSec, width: w, height: h, poster: await poster, avgColor };
  } finally {
    video.removeAttribute("src");
    video.load(); // release the decoder
    releaseSlot();
  }
}

async function probeImage(src: string): Promise<ProbeResult> {
  const img = new Image();
  img.crossOrigin = "anonymous";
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
