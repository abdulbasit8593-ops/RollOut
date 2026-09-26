/**
 * Waveform peaks decoded IN THE PAGE (the media standard R3 / S6): read a
 * clip's bytes, decode its audio track with WebAudio and fold it into
 * `WAVE_BUCKETS` max-abs buckets.
 *
 * These two functions are PRIVATE to the `peaks` job
 * (src/media/jobs/peaksJob.ts — the only importer; a test greps it). Nothing
 * else decodes a waveform: a surface declares a `peaks` need (`usePeaks`) and
 * the job answers from the persisted `peaks:<mediaKey>` record, the Python
 * worker (streamed, off the page), the bytes already in hand, or — only for
 * a surface that allows it (the Inspector, the Studio timeline, the Library
 * pane) — `decodePeaksInPage`, once per media ever, because the job persists
 * the answer. A canvas card never reaches this file.
 *
 * - Over the cap (`MAX_BYTES` / `MAX_SECONDS`, checked BEFORE any download:
 *   the blob's size, a `stat` for a disk file, else a HEAD request) → an
 *   EMPTY array: "no waveform" (the job stores it as a 0-byte record).
 * - Bytes that cannot be read (a missing blob, a file gone) → a thrown error
 *   with a `code`: nothing is persisted, the next need tries again.
 * - Bytes the browser cannot decode (no audio track, an unknown container)
 *   → the FLAT line (`isFlatPeaks`): a final answer, persisted — and the
 *   Terminal says why (tag `waveform`).
 * - A disk file is read with `fetch` (the asset protocol) first, then the fs
 *   plugin's `readFile`.
 */
import { isTauri, statFile } from "../platform/platform";
import { log } from "../plugins/terminal/store";

export const WAVE_BUCKETS = 640;
/** the largest file decoded in the page for a waveform (a 4-minute 1080p clip is ~300 MB) — the Python worker streams, so it has no cap */
export const MAX_BYTES = 400 * 1024 * 1024;
export const MAX_SECONDS = 600;
/** the value of every bucket of the "no audio decoded" line */
export const FLAT = 0.06;

/** a flat line = "no audio decoded"; callers may draw it differently (compared as a float32 — the array stores FLAT rounded) */
const FLAT32 = Math.fround(FLAT);
export const isFlatPeaks = (p: Float32Array): boolean => p.length > 0 && p.every((v) => v === FLAT32);

/** the "no audio" answer */
export const flatPeaks = (): Float32Array => new Float32Array(WAVE_BUCKETS).fill(FLAT);

/** pure: may a file of this size / length be decoded in the page? */
export const sizeAllows = (bytes: number, seconds: number): boolean => bytes <= MAX_BYTES && seconds <= MAX_SECONDS;

/** what an in-page decode reads: a Blob in hand (the blob store), or a URL (+ its disk path for the fs fallback) */
export type InPageSource = { blob: Blob } | { url: string; path?: string; sizeBytes?: number };

function readError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

async function sizeOf(src: { url: string; path?: string; sizeBytes?: number }): Promise<number> {
  if (src.sizeBytes && src.sizeBytes > 0) return src.sizeBytes;
  if (src.path && isTauri) {
    const st = await statFile(src.path);
    if (st) return st.size;
  }
  try {
    const head = await fetch(src.url, { method: "HEAD" });
    const len = Number(head.headers.get("content-length") ?? 0);
    if (len > 0) return len;
  } catch {
    /* the asset protocol may refuse HEAD — the GET below still checks the length it got */
  }
  return 0;
}

async function bytesOf(src: { url: string; path?: string }, signal?: AbortSignal): Promise<ArrayBuffer> {
  try {
    const r = await fetch(src.url, signal ? { signal } : undefined);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = await r.arrayBuffer();
    if (b.byteLength > 0) return b;
    throw new Error("empty response");
  } catch (e) {
    if (signal?.aborted) throw readError("CANCELLED", "the waveform is no longer needed");
    if (!src.path || !isTauri) throw readError("READ_FAILED", `could not read the clip: ${e instanceof Error ? e.message : String(e)}`);
    const { readFile } = await import("@tauri-apps/plugin-fs");
    const u8 = await readFile(src.path);
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  }
}

/** pure: fold decoded samples into `buckets` max-abs peaks, normalised so the loudest is 1 */
export function foldPeaks(data: Float32Array, buckets = WAVE_BUCKETS): Float32Array {
  const peaks = new Float32Array(buckets);
  const per = Math.max(1, Math.floor(data.length / buckets));
  for (let b = 0; b < buckets; b++) {
    let max = 0;
    const start = b * per;
    const end = Math.min(data.length, start + per);
    for (let i = start; i < end; i += 4) {
      const v = Math.abs(data[i]);
      if (v > max) max = v;
    }
    peaks[b] = max;
  }
  let top = 0.001;
  for (let b = 0; b < buckets; b++) if (peaks[b] > top) top = peaks[b];
  for (let b = 0; b < buckets; b++) peaks[b] = peaks[b] / top;
  return peaks;
}

/** decode bytes already in hand (a clip just generated, a blob-store clip): peaks, or the flat "no audio" line */
export async function decodePeaksFromBytes(label: string, bytes: ArrayBuffer | Blob, durationSec = 0): Promise<Float32Array> {
  const size = bytes instanceof Blob ? bytes.size : bytes.byteLength;
  if (!sizeAllows(size, durationSec)) {
    log("waveform", `${label}: ${Math.round(size / 1048576)} MB / ${Math.round(durationSec)} s is over the in-page waveform cap (${Math.round(MAX_BYTES / 1048576)} MB, ${MAX_SECONDS} s) — no waveform unless the Python worker makes it`);
    return new Float32Array(0);
  }
  try {
    const buf = bytes instanceof Blob ? await bytes.arrayBuffer() : bytes;
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const audio = await ctx.decodeAudioData(buf);
    return foldPeaks(audio.getChannelData(0));
  } catch (e) {
    log("waveform", `${label}: no waveform — ${e instanceof Error ? e.message : String(e)} (the clip may have no audio track, or the browser cannot decode its container)`);
    return flatPeaks();
  }
}

/** read a clip's WHOLE bytes in the page and decode them — the last resort, once per media ever (the job persists it) */
export async function decodePeaksInPage(label: string, src: InPageSource, durationSec = 0, signal?: AbortSignal): Promise<Float32Array> {
  if (durationSec > MAX_SECONDS) return decodePeaksFromBytes(label, new Blob([]), durationSec);
  if ("blob" in src) return decodePeaksFromBytes(label, src.blob, durationSec);
  const size = await sizeOf(src);
  if (size > MAX_BYTES) {
    log("waveform", `${label}: ${Math.round(size / 1048576)} MB is over the ${Math.round(MAX_BYTES / 1048576)} MB in-page waveform cap — no waveform unless the Python worker makes it`);
    return new Float32Array(0);
  }
  if (signal?.aborted) throw readError("CANCELLED", "the waveform is no longer needed");
  const bytes = await bytesOf(src, signal);
  if (signal?.aborted) throw readError("CANCELLED", "the waveform is no longer needed");
  return decodePeaksFromBytes(label, bytes, durationSec);
}
