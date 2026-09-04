/**
 * The Export B-Rolls pipeline. For every item:
 *   no edits  → BYTE-COPY the original into the destination under its
 *               library name (lossless, instant)
 *   has edits → play the clip offscreen from IN to OUT at SPEED, capture
 *               canvas video + element audio with MediaRecorder, and write
 *               the trimmed .webm (realtime render — a progress callback
 *               keeps the UI honest)
 * Desktop writes into the picked folder via plugin-fs; the browser demo
 * falls back to triggering downloads.
 */
import { copyFile, writeFile } from "@tauri-apps/plugin-fs";
import { acquireVideoSlot } from "../../kernel/media/videoSlots";
import { getPosterUrl } from "../../media/posterUrls";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "../../platform/platform";
import { absolutePath, sanitizeFilename } from "./libraryCore";
import { itemSrc } from "./libraryFs";
import { getStorage } from "../../storage/storage";
import type { LibraryItem, LibraryRoot } from "./types";

export interface ExportProgress {
  total: number;
  done: number;
  current: string;
}

export async function pickExportFolder(): Promise<string | null> {
  if (!isTauri) return "downloads"; // browser: downloads, no folder to pick
  const picked = await openDialog({ directory: true, multiple: false, title: "Export b-rolls into…" });
  return typeof picked === "string" ? picked : null;
}

function joinOut(dir: string, filename: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  return `${dir}${dir.endsWith(sep) ? "" : sep}${filename}`;
}

function extOf(relPath: string): string {
  return relPath.split(".").pop()?.toLowerCase() ?? "mp4";
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** Realtime trim+speed render of one clip to a webm blob. */
async function renderEdited(src: string, item: LibraryItem): Promise<Blob> {
  const edit = item.edit!;
  const releaseSlot = acquireVideoSlot("export"); // rule 6 — released in the finally, even when the export fails (review M4)
  const video = document.createElement("video");
  try {
    video.src = src;
    video.crossOrigin = "anonymous";
    video.muted = false;
    video.preservesPitch = true;
    await new Promise<void>((res, rej) => {
      video.onloadedmetadata = () => res();
      video.onerror = () => rej(new Error("load failed"));
    });

    const w = video.videoWidth || item.width || 1080;
    const h = video.videoHeight || item.height || 1920;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;

    const stream = canvas.captureStream(30);
    // Route the element's audio into the recording (nothing hits the speakers).
    try {
      const ac = new AudioContext();
      const source = ac.createMediaElementSource(video);
      const dest = ac.createMediaStreamDestination();
      source.connect(dest);
      const track = dest.stream.getAudioTracks()[0];
      if (track) stream.addTrack(track);
    } catch {
      /* no audio track — video-only export */
    }

    const mime = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 12_000_000 } : undefined);
    const chunks: BlobPart[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    const stopped = new Promise<void>((res) => (rec.onstop = () => res()));

    video.currentTime = edit.inSec;
    video.playbackRate = edit.speed;
    await new Promise<void>((res) => (video.onseeked = () => res()));

    let raf = 0;
    const paint = () => {
      ctx.drawImage(video, 0, 0, w, h);
      raf = requestAnimationFrame(paint);
    };

    rec.start(250);
    paint();
    await video.play();
    await new Promise<void>((res) => {
      const check = () => {
        if (video.currentTime >= edit.outSec - 0.03 || video.ended) res();
        else setTimeout(check, 40);
      };
      check();
    });
    video.pause();
    cancelAnimationFrame(raf);
    rec.stop();
    await stopped;
    return new Blob(chunks, { type: mime ?? "video/webm" });
  } finally {
    video.src = "";
    releaseSlot();
  }
}

function hasRealEdit(item: LibraryItem): boolean {
  const e = item.edit;
  if (!e) return false;
  const dur = item.durationSec ?? Infinity;
  return e.speed !== 1 || e.inSec > 0.01 || e.outSec < dur - 0.01;
}

export async function exportItems(
  items: LibraryItem[],
  roots: LibraryRoot[],
  destDir: string,
  onProgress: (p: ExportProgress) => void,
): Promise<{ exported: number; failed: number }> {
  let done = 0;
  let failed = 0;
  const used = new Set<string>();
  const uniqueName = (base: string, ext: string) => {
    let name = `${base}.${ext}`;
    let n = 2;
    while (used.has(name.toLowerCase())) name = `${base}-${n++}.${ext}`;
    used.add(name.toLowerCase());
    return name;
  };

  for (const item of items) {
    onProgress({ total: items.length, done, current: item.name });
    try {
      const loc = item.locations[0];
      const root = roots.find((r) => r.id === loc?.rootId);
      const src = item.mediaBlobKey ? await getPosterUrl(item.mediaBlobKey) : itemSrc(item, roots); // blob-backed clips resolve lazily (no boot warm-up)
      if (!loc || !src) throw new Error("no live location");

      if (hasRealEdit(item)) {
        const blob = await renderEdited(src, item);
        const filename = uniqueName(sanitizeFilename(item.name), "webm");
        if (isTauri) await writeFile(joinOut(destDir, filename), new Uint8Array(await blob.arrayBuffer()));
        else downloadBlob(filename, blob);
      } else if (item.mediaBlobKey) {
        // canvas-generated clip: its bytes live in the blob store
        const blob = await getStorage().getPoster(item.mediaBlobKey);
        if (!blob) throw new Error("stored bytes missing");
        const filename = uniqueName(sanitizeFilename(item.name), "webm");
        if (isTauri) await writeFile(joinOut(destDir, filename), new Uint8Array(await blob.arrayBuffer()));
        else downloadBlob(filename, blob);
      } else {
        const copyAbs = loc.absPath ?? (root && root.kind !== "canvas" ? absolutePath(root, loc.relPath) : null);
        const filename = uniqueName(sanitizeFilename(item.name), extOf(loc.absPath ?? loc.relPath));
        if (isTauri && copyAbs) await copyFile(copyAbs, joinOut(destDir, filename));
        else if (!isTauri) downloadBlob(filename, await (await fetch(src)).blob());
        else throw new Error("no source to copy");
      }
    } catch (err) {
      console.warn("library.export", { id: item.id, err: String(err) });
      failed++;
    }
    done++;
  }
  onProgress({ total: items.length, done, current: "" });
  return { exported: done - failed, failed };
}
