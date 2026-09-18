/**
 * Waveform peaks for the timeline, the Audio card, the AudioView and the
 * Studio's audio tiles: read the clip's bytes ONCE, decode the audio track
 * with WebAudio, and reduce it to N peak buckets.
 *
 * 2026-09-17 (the fluid-UI pass): the cache is keyed by the MEDIA (its URL),
 * so the card, the clip and the tile of one file share a single read —
 * three readers used to pull a 190 MB file three times over, on every
 * selection. The size is checked BEFORE any download (`stat` for a disk
 * file, else a HEAD request, else the caller's size); a file over the cap
 * is remembered as "no waveform" and never fetched again. The decode is
 * scheduled when the browser is idle, so a click never waits behind it.
 * The bytes come from `fetch(src)` first; when that fails for a disk file
 * they are read through the fs plugin. A clip without audio, or one the
 * browser cannot decode, yields a flat, near-silent line — and the Terminal
 * says why (tag `waveform`).
 */
import { isTauri, statFile } from "../platform/platform";
import { log } from "../plugins/terminal/store";

const cache = new Map<string, Float32Array>();
const inflight = new Map<string, Promise<Float32Array>>();

export const WAVE_BUCKETS = 640;
/** the largest file we decode for a waveform (a 4-minute 1080p clip is ~300 MB) */
export const MAX_BYTES = 400 * 1024 * 1024;
export const MAX_SECONDS = 600;
const FLAT = 0.06;

/** a flat line = "no audio decoded"; callers may draw it differently */
export const isFlatPeaks = (p: Float32Array): boolean => p.length > 0 && p.every((v) => v === FLAT);

/** pure: may a file of this size / length get a waveform? */
export const sizeAllows = (bytes: number, seconds: number): boolean => bytes <= MAX_BYTES && seconds <= MAX_SECONDS;

const idle = (): Promise<void> => new Promise((r) => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 30)));

async function sizeOf(src: string, path: string | undefined, hint: number): Promise<number> {
  if (hint > 0) return hint;
  if (path && isTauri) {
    const st = await statFile(path);
    if (st) return st.size;
  }
  try {
    const head = await fetch(src, { method: "HEAD" });
    const len = Number(head.headers.get("content-length") ?? 0);
    if (len > 0) return len;
  } catch {
    /* the asset protocol may refuse HEAD — the GET below still checks the length it got */
  }
  return 0;
}

async function bytesOf(src: string, path?: string): Promise<ArrayBuffer> {
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = await r.arrayBuffer();
    if (b.byteLength > 0) return b;
    throw new Error("empty response");
  } catch (e) {
    if (!path || !isTauri) throw e;
    const { readFile } = await import("@tauri-apps/plugin-fs");
    const u8 = await readFile(path);
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  }
}

/** peaks for one media file — `itemId` is only a label for the Terminal now; the cache is per `src` */
export function getPeaks(itemId: string, src: string, durationSec = 0, sizeBytes = 0, path?: string): Promise<Float32Array> {
  if (durationSec > MAX_SECONDS) return Promise.resolve(new Float32Array(0));
  const hit = cache.get(src);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(src);
  if (pending) return pending;

  const p = (async () => {
    try {
      const size = await sizeOf(src, path, sizeBytes);
      if (size > MAX_BYTES) {
        log("waveform", `${itemId}: ${Math.round(size / 1048576)} MB is over the ${Math.round(MAX_BYTES / 1048576)} MB waveform cap — no waveform for this file`);
        const none = new Float32Array(0);
        cache.set(src, none);
        return none;
      }
      await idle(); // never in the way of a click or a drag
      const bytes = await bytesOf(src, path);
      if (bytes.byteLength > MAX_BYTES) {
        const none = new Float32Array(0);
        cache.set(src, none);
        return none;
      }
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const audio = await ctx.decodeAudioData(bytes);
      const data = audio.getChannelData(0);
      const peaks = new Float32Array(WAVE_BUCKETS);
      const per = Math.max(1, Math.floor(data.length / WAVE_BUCKETS));
      for (let b = 0; b < WAVE_BUCKETS; b++) {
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
      for (let b = 0; b < WAVE_BUCKETS; b++) if (peaks[b] > top) top = peaks[b];
      for (let b = 0; b < WAVE_BUCKETS; b++) peaks[b] = peaks[b] / top;
      cache.set(src, peaks);
      return peaks;
    } catch (e) {
      log("waveform", `${itemId}: no waveform — ${e instanceof Error ? e.message : String(e)} (the clip may have no audio track, or the browser cannot decode its container)`);
      const flat = new Float32Array(WAVE_BUCKETS).fill(FLAT);
      cache.set(src, flat);
      return flat;
    } finally {
      inflight.delete(src);
    }
  })();
  inflight.set(src, p);
  return p;
}

/** how many media files have a waveform decoded this session (the HUD) */
export const peaksCacheSize = (): number => cache.size;

/** forget a cached waveform (a file whose bytes changed) */
export function forgetPeaks(src: string): void {
  cache.delete(src);
}
