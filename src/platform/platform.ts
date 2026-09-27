/**
 * The ONLY file that talks to Tauri. Everything else calls these four helpers,
 * so the app also runs as a plain browser demo (`npm run dev` in Chrome):
 * dropped files then arrive as session-only blob URLs instead of real paths.
 *
 * Windows/WebView2 note (important!): Tauri's native drag-drop handler
 * (`dragDropEnabled: true`) is what gives us real file PATHS on drop — but on
 * Windows it also swallows HTML5 drag events inside the webview. That is why
 * the dock uses a pointer-ghost drag (see canvas/dockDrag.ts) instead of HTML5
 * draggable, and why nothing else in the app may rely on HTML5 DnD.
 */
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { DroppedFile } from "../types";
import { kindFromName } from "../utils/format";
import { urlCache } from "../kernel/media/urlCache";

export const isTauri: boolean =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * The window is closing (Tauri): Rust holds the close (`src-tauri/src/closing.rs`), emits
 * `app://close-requested`, and destroys the window once the webview answers `app_close_ready` — or after
 * its own grace. `beforeClose` runs first (the canvas flush); its failure never keeps the window open.
 * A no-op in the browser (`pagehide` covers it there). Returns the unsubscribe.
 */
export function onAppCloseRequested(beforeClose: () => Promise<void>): () => void {
  if (!isTauri) return () => {};
  let unlisten: (() => void) | null = null;
  let disposed = false;
  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const { invoke } = await import("@tauri-apps/api/core");
    const un = await listen("app://close-requested", () => {
      void beforeClose()
        .catch(() => undefined)
        .finally(() => void invoke("app_close_ready").catch(() => undefined));
    });
    if (disposed) un();
    else unlisten = un;
  })();
  return () => {
    disposed = true;
    unlisten?.();
  };
}

/** Size + mtime of a disk file (one plugin-fs IPC; `fs:allow-stat **` is granted). null in the browser or on failure. */
export async function statFile(path: string): Promise<{ size: number; lastModified: number } | null> {
  if (!isTauri) return null;
  try {
    const { stat } = await import("@tauri-apps/plugin-fs");
    const info = await stat(path);
    return { size: Number(info.size), lastModified: info.mtime ? info.mtime.getTime() : 0 };
  } catch {
    return null;
  }
}

/** Turn an asset "path" into something a <video>/<img> can load. */
export function toMediaSrc(path: string, ephemeral?: boolean): string {
  if (ephemeral || !isTauri) return path; // already a blob: URL in browser mode
  return convertFileSrc(path);
}

/** Browser demo: a session blob URL for a dropped File — counted by the media plane, never revoked (it IS the path). */
function sessionUrl(f: File): string {
  const url = URL.createObjectURL(f);
  urlCache.registerForeign("platform.drop", url, f.size);
  return url;
}

function baseName(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

/** Keep media files only; report how many we ignored. */
export function filterMedia(files: DroppedFile[]): { kept: DroppedFile[]; ignored: number } {
  const kept = files.filter((f) => kindFromName(f.name) !== null);
  return { kept, ignored: files.length - kept.length };
}

/** "Import media" button — native multi-file dialog, or an <input> in browser mode. */
export async function pickMediaFiles(): Promise<DroppedFile[]> {
  if (isTauri) {
    const picked = await openDialog({
      multiple: true,
      title: "Import media",
      filters: [
        { name: "Media", extensions: ["mp4", "mov", "webm", "m4v", "mkv", "jpg", "jpeg", "png", "webp", "gif", "bmp"] },
      ],
    });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    return paths.map((p) => ({ path: p, name: baseName(p), ephemeral: false }));
  }
  // Browser demo mode
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "video/*,image/*";
    input.onchange = () => {
      const files = Array.from(input.files ?? []).map((f) => ({
        path: sessionUrl(f),
        name: f.name,
        ephemeral: true,
        size: f.size,
        lastModified: f.lastModified,
      }));
      resolve(files);
    };
    input.click();
  });
}

export interface DropHandler {
  (files: DroppedFile[], client: { x: number; y: number }): void;
}

/**
 * Listen for files dropped onto the window from the OS.
 * Returns an unsubscribe function.
 */
export function listenForOsFileDrops(onDrop: DropHandler): () => void {
  if (isTauri) {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type !== "drop") return;
        const dpr = window.devicePixelRatio || 1;
        // Tauri reports a *physical* position; convert to CSS pixels.
        const client = { x: event.payload.position.x / dpr, y: event.payload.position.y / dpr };
        const files: DroppedFile[] = event.payload.paths.map((p) => ({
          path: p,
          name: baseName(p),
          ephemeral: false,
        }));
        onDrop(files, client);
      })
      .then((un) => {
        if (disposed) un();
        else unlisten = un;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }

  // Browser demo mode: classic HTML5 drop with blob URLs (session-only).
  const over = (e: DragEvent) => e.preventDefault();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    const files: DroppedFile[] = Array.from(e.dataTransfer?.files ?? []).map((f) => ({
      path: sessionUrl(f),
      name: f.name,
      ephemeral: true,
      size: f.size,
      lastModified: f.lastModified,
    }));
    if (files.length > 0) onDrop(files, { x: e.clientX, y: e.clientY });
  };
  window.addEventListener("dragover", over);
  window.addEventListener("drop", drop);
  return () => {
    window.removeEventListener("dragover", over);
    window.removeEventListener("drop", drop);
  };
}
