/**
 * Frame capture for the timeline (FP2-4): one frame of a clip at a source
 * second, as a JPEG the size of the timeline's frame — the freeze-frame
 * still. Uses an offscreen <video> that reports a decoder slot (rule 6) and
 * releases it. DOM only: headless callers get NOT_AVAILABLE.
 */
import { acquireVideoSlot } from "../../../kernel/media/videoSlots";
import { KernelError } from "../../../kernel/protocol/errors";
import { crossOriginFor } from "../../../media/grade/renderer";

export async function captureFrame(url: string, sourceSec: number, size: { width: number; height: number }): Promise<Blob> {
  if (typeof document === "undefined") throw new KernelError("NOT_AVAILABLE", "Freeze frame needs the app's decoder.", "Run it from the app UI.");
  const release = acquireVideoSlot("studio.capture");
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  const co = crossOriginFor(url);
  if (co) video.crossOrigin = co;
  try {
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timed out")), 20_000);
      video.onloadedmetadata = () => {
        clearTimeout(t);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(t);
        reject(new Error("the clip failed to load"));
      };
    });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("seek timed out")), 20_000);
      video.onseeked = () => {
        clearTimeout(t);
        resolve();
      };
      video.onerror = () => {
        clearTimeout(t);
        reject(new Error("seek failed"));
      };
      video.currentTime = Math.max(0, Math.min(isFinite(video.duration) ? video.duration : sourceSec, sourceSec));
    });
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d canvas unavailable");
    // cover the frame, centred (the same fit the preview uses for a clip with an identity transform)
    const vw = video.videoWidth || size.width;
    const vh = video.videoHeight || size.height;
    const scale = Math.max(size.width / vw, size.height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    ctx.drawImage(video, (size.width - dw) / 2, (size.height - dh) / 2, dw, dh);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
    if (!blob) throw new Error("encode failed");
    return blob;
  } catch (e) {
    throw new KernelError("NOT_AVAILABLE", `Could not capture the frame: ${e instanceof Error ? e.message : String(e)}`, "");
  } finally {
    video.removeAttribute("src");
    video.load();
    release();
  }
}
