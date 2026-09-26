/**
 * All the library's IO, both platforms:
 *   desktop (Tauri)  — plugin-fs: recursive readDir, stat, seek+read for the
 *                      head/tail fingerprint, manifest read/write
 *   browser demo     — File System Access API (session-only roots; File
 *                      handles kept in memory, manifests offered as download)
 *
 * Fingerprint = SHA-256(first 128 KB + last 128 KB + size). Reading only the
 * ends keeps scanning fast (the fclones/rmlint trick) while identical files
 * still collide into the same id — which is exactly what we want.
 */
import { open, readDir, readTextFile, stat, writeTextFile, exists, SeekMode } from "@tauri-apps/plugin-fs";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isTauri, toMediaSrc } from "../../platform/platform";
import { peekPosterUrl } from "../../media/posterUrls";
import { urlCache } from "../../kernel/media/urlCache";
import { absolutePath, isMediaFile, manifestPathFor, parseManifest, type ScanEntry } from "./libraryCore";
import type { LibraryItem, LibraryManifest, LibraryRoot } from "./types";
import type { MediaHandle } from "../../kernel/protocol/media";
import { MANIFEST_NAME } from "./types";
import { newId } from "../../utils/ids";

const CHUNK = 128 * 1024;

/* ------------------------------ fingerprints ------------------------------ */

async function sha256Hex(parts: Uint8Array[]): Promise<string> {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    buf.set(p, at);
    at += p.length;
  }
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sizeBytes(size: number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(size));
  return b;
}

async function readAt(file: Awaited<ReturnType<typeof open>>, offset: number, len: number): Promise<Uint8Array> {
  await file.seek(offset, SeekMode.Start);
  const out = new Uint8Array(len);
  let got = 0;
  while (got < len) {
    const n = await file.read(out.subarray(got));
    if (n === null || n === 0) break;
    got += n;
  }
  return out.subarray(0, got);
}

export async function fingerprintPath(absPath: string, size: number): Promise<string> {
  const file = await open(absPath, { read: true });
  try {
    const head = await readAt(file, 0, Math.min(CHUNK, size));
    const tail = size > CHUNK ? await readAt(file, Math.max(0, size - CHUNK), Math.min(CHUNK, size)) : new Uint8Array(0);
    return await sha256Hex([head, tail, sizeBytes(size)]);
  } finally {
    await file.close();
  }
}

export async function fingerprintBlob(file: Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, Math.min(CHUNK, file.size)).arrayBuffer());
  const tail =
    file.size > CHUNK
      ? new Uint8Array(await file.slice(Math.max(0, file.size - CHUNK), file.size).arrayBuffer())
      : new Uint8Array(0);
  return sha256Hex([head, tail, sizeBytes(file.size)]);
}

/* ----------------------------- browser handles ----------------------------- */

/** Session-only maps for the browser demo: rootId → dir handle, loc → File. */
const browserRoots = new Map<string, FileSystemDirectoryHandle>();
const browserFiles = new Map<string, File>();
const browserUrls = new Map<string, string>();

const locKey = (rootId: string, relPath: string) => `${rootId}::${relPath}`;

/* ------------------------------- pick a root ------------------------------- */

export async function pickLibraryRoot(): Promise<LibraryRoot | null> {
  if (isTauri) {
    const picked = await openDialog({ directory: true, multiple: false, title: "Choose a b-roll folder" });
    if (typeof picked !== "string") return null;
    const name = picked.split(/[\\/]/).filter(Boolean).pop() ?? picked;
    return { id: newId("root"), path: picked, name, addedAt: Date.now() };
  }
  const anyWindow = window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> };
  if (!anyWindow.showDirectoryPicker) return null;
  try {
    const handle = await anyWindow.showDirectoryPicker();
    const root: LibraryRoot = {
      id: newId("root"),
      path: handle.name,
      name: handle.name,
      addedAt: Date.now(),
      ephemeral: true,
    };
    browserRoots.set(root.id, handle);
    return root;
  } catch {
    return null; // user cancelled
  }
}

/* --------------------------------- scanning -------------------------------- */

export interface ScanProgress {
  found: number;
  hashed: number;
}

async function walkDesktop(dir: string, rel: string, out: { relPath: string; size: number }[]): Promise<void> {
  const entries = await readDir(dir);
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const sep = dir.includes("\\") ? "\\" : "/";
    const childAbs = `${dir}${dir.endsWith(sep) ? "" : sep}${entry.name}`;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory) {
      await walkDesktop(childAbs, childRel, out);
    } else if (entry.isFile && isMediaFile(entry.name)) {
      const info = await stat(childAbs);
      out.push({ relPath: childRel, size: Number(info.size) });
    }
  }
}

async function walkBrowser(
  rootId: string,
  handle: FileSystemDirectoryHandle,
  rel: string,
  out: { relPath: string; size: number }[],
): Promise<void> {
  // @ts-expect-error async iteration of directory handles is Chromium-only
  for await (const [name, child] of handle.entries()) {
    if (name.startsWith(".")) continue;
    const childRel = rel ? `${rel}/${name}` : name;
    if (child.kind === "directory") {
      await walkBrowser(rootId, child as FileSystemDirectoryHandle, childRel, out);
    } else if (isMediaFile(name)) {
      const file = await (child as FileSystemFileHandle).getFile();
      browserFiles.set(locKey(rootId, childRel), file);
      out.push({ relPath: childRel, size: file.size });
    }
  }
}

/** Phase 11: the scan became steerable — a worker hasher, a cancel probe. */
export interface ScanOptions {
  /** A path-based hasher (the media-worker); a per-file failure falls back to
   *  the in-page fingerprint — the digests are byte-identical (the parity
   *  fixtures prove it), so a mid-scan fallback is invisible in the data. */
  hashPath?: (absPath: string, size: number) => Promise<string>;
  /** Checked between files; true throws { code: "SCAN_CANCELLED" }. */
  cancelled?: () => boolean;
  /** Called ONCE-per-cause when hashPath failed and the fallback took over. */
  onHashFallback?: (e: unknown) => void;
}

/** List + fingerprint every video under a root. */
export async function scanRoot(
  root: LibraryRoot,
  onProgress?: (p: ScanProgress) => void,
  opts?: ScanOptions,
): Promise<ScanEntry[]> {
  const found: { relPath: string; size: number }[] = [];
  if (isTauri) await walkDesktop(root.path, "", found);
  else {
    const handle = browserRoots.get(root.id);
    if (!handle) return [];
    await walkBrowser(root.id, handle, "", found);
  }
  onProgress?.({ found: found.length, hashed: 0 });

  const entries: ScanEntry[] = [];
  for (const f of found) {
    if (opts?.cancelled?.()) {
      throw Object.assign(new Error("the scan was cancelled"), { code: "SCAN_CANCELLED" });
    }
    let hash: string;
    if (isTauri) {
      const abs = absolutePath(root, f.relPath);
      if (opts?.hashPath) {
        try {
          hash = await opts.hashPath(abs, f.size);
        } catch (e) {
          opts.onHashFallback?.(e);
          hash = await fingerprintPath(abs, f.size); // same digest, slower lane (I1)
        }
      } else {
        hash = await fingerprintPath(abs, f.size);
      }
    } else {
      hash = await fingerprintBlob(browserFiles.get(locKey(root.id, f.relPath))!);
    }
    entries.push({ relPath: f.relPath, size: f.size, hash });
    onProgress?.({ found: found.length, hashed: entries.length });
  }
  return entries;
}

/* -------------------------------- manifests -------------------------------- */

export async function readRootManifest(root: LibraryRoot): Promise<LibraryManifest | null> {
  try {
    if (isTauri) {
      const path = manifestPathFor(root);
      if (!(await exists(path))) return null;
      return parseManifest(await readTextFile(path));
    }
    const handle = browserRoots.get(root.id);
    if (!handle) return null;
    const fileHandle = await handle.getFileHandle(MANIFEST_NAME).catch(() => null);
    if (!fileHandle) return null;
    return parseManifest(await (await fileHandle.getFile()).text());
  } catch {
    return null;
  }
}

/** Write the sidecar into the root (desktop). Browser roots return false. */
export async function writeRootManifest(root: LibraryRoot, manifest: LibraryManifest): Promise<boolean> {
  if (!isTauri) return false;
  try {
    await writeTextFile(manifestPathFor(root), JSON.stringify(manifest, null, 2));
    return true;
  } catch (err) {
    console.warn("library.manifest.write", { root: root.path, err: String(err) });
    return false;
  }
}

/** Browser fallback for exporting: download a JSON file. */
export { downloadJson } from "../../utils/download"; // FP1-6: a core utility now (Documents uses it too, and core may not import this plugin)

/* -------------------------------- playback -------------------------------- */

/** A playable/probe-able src for an item's first live location. */
export function itemSrc(item: LibraryItem, roots: LibraryRoot[]): string | null {
  // canvas-generated clips play from their stored bytes
  if (item.mediaBlobKey) {
    const url = peekPosterUrl(item.mediaBlobKey);
    if (url) return url;
  }
  for (const loc of item.locations) {
    const root = roots.find((r) => r.id === loc.rootId);
    if (!root) continue;
    if (loc.absPath && isTauri) return toMediaSrc(loc.absPath, false);
    if (root.kind === "canvas") continue;
    if (isTauri) return toMediaSrc(absolutePath(root, loc.relPath), false);
    const key = locKey(loc.rootId, loc.relPath);
    const cached = browserUrls.get(key);
    if (cached) return cached;
    const file = browserFiles.get(key);
    if (!file) continue;
    const url = URL.createObjectURL(file);
    browserUrls.set(key, url);
    urlCache.registerForeign("library.browserFile", url, file.size); // counted (browser demo only)
    return url;
  }
  return null;
}

/**
 * The item's bytes as a MediaHandle (the media plane's name for them) — what a `peaks` need is declared on:
 * the blob-store clip first, else the first live disk location (desktop), else the session URL (browser demo).
 */
export function itemHandle(item: LibraryItem, roots: LibraryRoot[]): MediaHandle | null {
  if (item.mediaBlobKey) return { src: "blob", key: item.mediaBlobKey };
  if (isTauri) {
    for (const loc of item.locations) {
      const root = roots.find((r) => r.id === loc.rootId);
      if (!root) continue;
      if (loc.absPath) return { src: "file", path: loc.absPath };
      if (root.kind !== "canvas") return { src: "file", path: absolutePath(root, loc.relPath) };
    }
    return null;
  }
  const url = itemSrc(item, roots);
  return url ? { src: "ephemeral", url } : null;
}
