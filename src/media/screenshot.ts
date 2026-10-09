/**
 * `media.screenshot` (FP3-1): the frame a node's mounted preview is showing,
 * at the clip's native size, as a NEW image card right of the clip. Canvas-
 * native — no Library round trip (the Library preview keeps its own button
 * and ingest). The frame comes from the <video> the user is looking at
 * (Inspector or fullscreen), so "what you see is what you get"; without a
 * mounted preview the command says so instead of guessing a time.
 */
import { canvasStore } from "../state/canvasStore";
import { KernelError } from "../kernel/protocol/errors";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { storePicture } from "./pictures";
import { placeAssetBeside } from "../canvas/placeBeside";
import { displayName } from "../canvas/displayName";
import { newId } from "../utils/ids";
import { previewVideoFor } from "./previewVideos";
import { fmtTime } from "../inspector/format";

export interface ScreenshotResult {
  newNodeId: string;
  width: number;
  height: number;
  atSec: number;
}

function grabFrame(v: HTMLVideoElement): Promise<{ blob: Blob; avgColor: string }> {
  return new Promise((resolve, reject) => {
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return reject(new KernelError("NOT_READY", "No 2D canvas is available to capture the frame.", ""));
    ctx.drawImage(v, 0, 0);
    let avgColor = "#3a3a3a";
    try {
      const s = document.createElement("canvas");
      s.width = 1;
      s.height = 1;
      const sctx = s.getContext("2d")!;
      sctx.drawImage(c, 0, 0, 1, 1);
      const [r, g, b] = sctx.getImageData(0, 0, 1, 1).data;
      const hex = (n: number) => n.toString(16).padStart(2, "0");
      avgColor = `#${hex(r)}${hex(g)}${hex(b)}`;
    } catch {
      /* a tainted readback keeps the neutral colour */
    }
    try {
      c.toBlob((blob) => (blob ? resolve({ blob, avgColor }) : reject(new KernelError("NOT_READY", "The frame could not be encoded (the clip may be served without CORS).", "Send the clip to the Library and take the screenshot from its preview."))), "image/png");
    } catch (e) {
      reject(new KernelError("NOT_READY", "The frame could not be read (a tainted canvas — the clip is served without CORS).", e instanceof Error ? e.message : String(e)));
    }
  });
}

export async function screenshotNode(nodeId: string): Promise<ScreenshotResult> {
  const node = canvasStore.getState().nodes.find((n) => n.id === nodeId);
  if (!node) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "");
  const like = { id: node.id, type: node.type, data: node.data as Record<string, unknown> };
  if (mediaTypeOf(like) !== "video") throw new KernelError("UNSUPPORTED_NODE", "Only a video card can be screenshotted.", "");
  const p = previewVideoFor(nodeId);
  if (!p) throw new KernelError("NOT_READY", "Open the clip in the Inspector or fullscreen first — the screenshot takes the frame the preview shows.", "");
  const v = p.el;
  if (v.readyState < 2 || v.videoWidth === 0) throw new KernelError("NOT_READY", "The preview is still loading — try again in a second.", "");
  const atSec = v.currentTime;
  const { blob, avgColor } = await grabFrame(v);
  const blobKey = `shot:${newId("shot")}`;
  await storePicture({ sourceKey: blobKey, bytes: blob }); // a screenshot card's picture is itself: stored once, its thumbnail made off the main thread
  const name = displayName(like, (id) => canvasStore.getState().nodes.find((n) => n.id === id)).text;
  // beside the clip, NOT selected: the selection (and so the Inspector) stays on the clip being watched
  const newNodeId = placeAssetBeside(nodeId, { kind: "image", name: `${name} · frame ${fmtTime(atSec)}`, blobKey, width: v.videoWidth, height: v.videoHeight, avgColor }, { select: false });
  if (!newNodeId) throw new KernelError("NOT_FOUND", "The clip left the canvas while the frame was captured.", "");
  return { newNodeId, width: v.videoWidth, height: v.videoHeight, atSec };
}
