/**
 * Waveform peaks for the timeline, the Audio card, the AudioView and the
 * Studio's audio tiles: read the clip's bytes, decode the audio track with
 * WebAudio, and reduce it to N peak buckets. Cached per item for the session.
 *
 * 2026-09-17: the bytes come from `fetch(src)` first; when that fails for a
 * DISK file (the desktop's asset protocol refuses cross-origin reads in some
 * WebView2 builds) they are read through the fs plugin instead (`path`).
 * A clip without audio, or one the browser cannot decode, yields a flat,
 * near-silent line so the timeline still renders — and the Terminal says
 * why (tag `waveform`), instead of a silent blank.
 */
import { isTauri } from "../platform/platform";
import { log } from "../plugins/terminal/store";

const cache = new Map<string, Float32Array>();
const inflight = new Map<string, Promise<Float32Array>>();

export const WAVE_BUCKETS = 640;
const MAX_BYTES = 160 * 1024 * 1024;

/** a flat line = "no audio decoded"; callers may draw it differently */
export const isFlatPeaks = (p: Float32Array): boolean => p.length > 0 && p.every((v) => v === 0.06);

async function bytesOf(src: string, path?: string): Promise<ArrayBuffer> {
  try {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = await r.arrayBuffer();
    if (b.byteLength > 0) return b;
    throw new Error("empty response");
  } catch (e) {
    if (!path || !isTauri) throw e;
    // the desktop fallback: the fs plugin (fs:allow-read is granted for media roots)
    const { readFile } = await import("@tauri-apps/plugin-fs");
    const u8 = await readFile(path);
    return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
  }
}

export function getPeaks(itemId: string, src: string, durationSec = 0, sizeBytes = 0, path?: string): Promise<Float32Array> {
  if (durationSec > 240 || sizeBytes > MAX_BYTES) return Promise.resolve(new Float32Array(0));
  const hit = cache.get(itemId);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(itemId);
  if (pending) return pending;

  const p = (async () => {
    try {
      const bytes = await bytesOf(src, path);
      if (bytes.byteLength > MAX_BYTES) {
        log("waveform", `${itemId}: too large to decode for a waveform (${Math.round(bytes.byteLength / 1048576)} MB) — a flat line instead`);
        return new Float32Array(0);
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
      // normalize so quiet clips still show shape
      const top = Math.max(0.001, ...peaks);
      for (let b = 0; b < WAVE_BUCKETS; b++) peaks[b] = peaks[b] / top;
      cache.set(itemId, peaks);
      return peaks;
    } catch (e) {
      log("waveform", `${itemId}: no waveform — ${e instanceof Error ? e.message : String(e)} (the clip may have no audio track, or the browser cannot decode its container)`);
      const flat = new Float32Array(WAVE_BUCKETS).fill(0.06);
      cache.set(itemId, flat);
      return flat;
    } finally {
      inflight.delete(itemId);
    }
  })();
  inflight.set(itemId, p);
  return p;
}

/** forget a cached waveform (a card whose bytes changed) */
export function forgetPeaks(itemId: string): void {
  cache.delete(itemId);
}
