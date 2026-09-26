/**
 * The thumbnail worker (a Vite module worker — `new Worker(new URL(...),
 * { type: "module" })` in encodeThumb.ts; no dependency). One request = one
 * picture: `createImageBitmap` decodes it, a second `createImageBitmap`
 * resizes it to the thumbnail's size (never upscaled), an `OffscreenCanvas`
 * encodes it as WebP (JPEG when the encoder answers with anything else).
 * Decode, resize and encode all run here, off the main thread.
 *
 * A `{cancel: id}` message marks a request no longer needed; it is checked
 * before the encode. A worker without OffscreenCanvas / createImageBitmap
 * answers `UNSUPPORTED` and the page falls back to its main-thread path.
 */
import { thumbSize } from "../tiers";
import type { ThumbCancel, ThumbReply, ThumbRequest } from "./encodeThumb";

const FALLBACK_TYPE = "image/jpeg";
const cancelled = new Set<number>();

const scope = self as unknown as {
  addEventListener(type: "message", cb: (e: MessageEvent<ThumbRequest | ThumbCancel>) => void): void;
  postMessage(m: ThumbReply): void;
};

function fail(id: number, code: string, e: unknown): void {
  scope.postMessage({ id, ok: false, code, message: e instanceof Error ? e.message : String(e) });
}

async function handle(req: ThumbRequest): Promise<void> {
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap !== "function") {
    fail(req.id, "UNSUPPORTED", "no OffscreenCanvas / createImageBitmap in this worker");
    return;
  }
  let full: ImageBitmap;
  try {
    full = await createImageBitmap(req.blob);
  } catch (e) {
    fail(req.id, "UNDECODABLE", e);
    return;
  }
  try {
    const [tw, th] = thumbSize(full.width, full.height, req.edge);
    const small = await createImageBitmap(full, { resizeWidth: tw, resizeHeight: th, resizeQuality: "high" });
    full.close();
    if (cancelled.delete(req.id)) {
      small.close();
      fail(req.id, "CANCELLED", "the thumbnail is no longer needed");
      return;
    }
    const canvas = new OffscreenCanvas(tw, th);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context on the OffscreenCanvas");
    ctx.drawImage(small, 0, 0);
    small.close();
    let out = await canvas.convertToBlob({ type: req.type, quality: req.quality });
    if (out.type !== req.type) out = await canvas.convertToBlob({ type: FALLBACK_TYPE, quality: req.quality });
    scope.postMessage({ id: req.id, ok: true, blob: out });
  } catch (e) {
    fail(req.id, "UNDECODABLE", e);
  } finally {
    cancelled.delete(req.id);
  }
}

scope.addEventListener("message", (e) => {
  const m = e.data;
  if ("cancel" in m) {
    cancelled.add(m.cancel);
    return;
  }
  void handle(m);
});
