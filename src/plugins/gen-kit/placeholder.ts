/**
 * The zero-credit local painters, extracted verbatim from the old engine.ts.
 * They implement FlowTransport so the engine can swap between "placeholder"
 * and "flow" without caring which is behind the seam. Kept as the default
 * transport: graph/layout/lifecycle work never burns credits.
 */
import type {
  GenImageRequest as FlowImageRequest,
  GenImageResult as FlowImageResult,
  GenTransport as FlowTransport,
  GenVideoRequest as FlowVideoRequest,
  GenVideoResult as FlowVideoResult,
  TransportCtx,
} from "./transport";
import { cancelledError } from "./transport";
import { abortableSleep, throwIfAborted } from "./abortable";

/** Small deterministic hash so the same prompt gives the same colors. */
function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hsl(h: number, s: number, l: number): string {
  return `hsl(${h % 360}, ${s}%, ${l}%)`;
}

async function paintImage(req: FlowImageRequest, signal?: AbortSignal): Promise<FlowImageResult> {
  const { width: w, height: h } = req;
  const seed = hash(`${req.prompt}|${req.model}|${req.seed}`);
  const hue = seed % 360;
  const avgColor = hsl(hue, 42, 34);

  // In tests (no DOM) return a tiny stub blob — the graph logic is what's
  // under test, not the pixels.
  if (typeof document === "undefined") {
    return { blob: new Blob([`placeholder ${seed}`], { type: "image/png" }), width: w, height: h, avgColor };
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  // Diagonal two-tone gradient from the prompt hash.
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, hsl(hue, 48, 26));
  grad.addColorStop(1, hsl(hue + 48 + (seed % 60), 52, 44));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // A few soft translucent circles for texture.
  for (let i = 0; i < 5; i++) {
    const r = (Math.abs(seed >> (i * 3)) % 40) / 100 + 0.12;
    ctx.beginPath();
    ctx.arc((Math.abs(seed >> i) % w), (Math.abs(seed >> (i + 7)) % h), Math.min(w, h) * r, 0, Math.PI * 2);
    ctx.fillStyle = `hsla(${hue + 30 * i}, 60%, ${55 + i * 5}%, 0.10)`;
    ctx.fill();
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.85),
  );
  // Fake latency so the "Generating…" state is visible and staggered (abortable — Phase 4).
  await abortableSleep(900 + (seed % 1400), signal);
  return { blob, width: w, height: h, avgColor };
}

/** How long the placeholder actually records (the badge shows the chosen duration). */
const CAPTURE_MS = 2400;

async function paintVideo(req: FlowVideoRequest, signal?: AbortSignal): Promise<FlowVideoResult> {
  const { width: w, height: h } = req;
  const seed = hash(`${req.prompt}|${req.model}|${req.durationSec}|${req.seed}`);
  const hue = seed % 360;
  const avgColor = hsl(hue, 42, 30);

  if (typeof document === "undefined") {
    return {
      blob: new Blob([`video ${seed}`], { type: "video/webm" }),
      poster: new Blob([`poster ${seed}`], { type: "image/jpeg" }),
      width: w,
      height: h,
      avgColor,
    };
  }

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const drawFrame = (t: number) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, hsl(hue + t * 18, 48, 24));
    grad.addColorStop(1, hsl(hue + 60 + t * 30, 52, 42));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      const phase = t * (0.6 + i * 0.25) + i * 1.7;
      ctx.beginPath();
      ctx.arc(
        w / 2 + Math.cos(phase) * w * 0.3,
        h / 2 + Math.sin(phase * 1.3) * h * 0.3,
        Math.min(w, h) * (0.12 + i * 0.05),
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = `hsla(${hue + 40 * i}, 60%, 60%, 0.12)`;
      ctx.fill();
    }
  };

  drawFrame(0);
  const poster = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("poster encode failed"))), "image/jpeg", 0.85),
  );

  // Record a short animated loop from the canvas — a real playable webm,
  // rendered locally so no credits are spent.
  const stream = canvas.captureStream(30);
  const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) =>
    typeof MediaRecorder !== "undefined" ? MediaRecorder.isTypeSupported(m) : false,
  );
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: BlobPart[] = [];
  rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
  const done = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
  rec.start();

  const t0 = performance.now();
  const stopCapture = () => {
    rec.stop();
    stream.getTracks().forEach((tr) => tr.stop());
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const tick = () => {
        if (signal?.aborted) {
          reject(cancelledError("placeholder video aborted mid-capture")); // checked inside the rAF tick (Phase 4)
          return;
        }
        const elapsed = performance.now() - t0;
        drawFrame(elapsed / 1000);
        if (elapsed >= CAPTURE_MS) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  } catch (e) {
    stopCapture(); // release the recorder + tracks before re-throwing
    throw e;
  }

  stopCapture();
  await done;
  const blob = new Blob(chunks, { type: mime ?? "video/webm" });
  return { blob, poster, width: w, height: h, avgColor };
}

export const placeholderTransport: FlowTransport = {
  // async so a pre-aborted signal becomes a rejection, never a synchronous throw into the queue
  async generateImage(req: FlowImageRequest, ctx?: TransportCtx): Promise<FlowImageResult> {
    throwIfAborted(ctx?.signal, "the placeholder image");
    return paintImage(req, ctx?.signal);
  },
  async generateVideo(req: FlowVideoRequest, ctx?: TransportCtx): Promise<FlowVideoResult> {
    throwIfAborted(ctx?.signal, "the placeholder video");
    return paintVideo(req, ctx?.signal);
  },
};
