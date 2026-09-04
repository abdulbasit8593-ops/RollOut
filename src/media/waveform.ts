/**
 * Waveform peaks for the timeline: fetch the clip's bytes, decode the audio
 * track with WebAudio, and reduce it to N peak buckets. Cached per item for
 * the session. Clips without audio (or undecodable containers) return a
 * flat, near-silent line so the timeline still renders.
 */
const cache = new Map<string, Float32Array>();
const inflight = new Map<string, Promise<Float32Array>>();

export const WAVE_BUCKETS = 640;

export function getPeaks(itemId: string, src: string, durationSec = 0, sizeBytes = 0): Promise<Float32Array> {
  if (durationSec > 240 || sizeBytes > 120 * 1024 * 1024) return Promise.resolve(new Float32Array(0));
  const hit = cache.get(itemId);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(itemId);
  if (pending) return pending;

  const p = (async () => {
    try {
      // huge files would freeze the app on full-file decode — flat line instead
      const head = await fetch(src, { method: "HEAD" }).catch(() => null);
      const len = Number(head?.headers.get("content-length") ?? 0);
      if (len > 120 * 1024 * 1024) return new Float32Array(0);
      const bytes = await (await fetch(src)).arrayBuffer();
      if (bytes.byteLength > 160 * 1024 * 1024) return new Float32Array(0);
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
    } catch {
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
