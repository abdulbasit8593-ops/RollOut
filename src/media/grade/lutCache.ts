/**
 * Baked LUTs by grade hash (FP1-3) — a slider drag re-bakes on every input,
 * so a value the user returns to (or the same grade on several nodes when
 * thumbnails render) must not bake twice. Eight entries, least recently used
 * out first; each entry is the RGBA8 upload form (33³ × 4 bytes ≈ 144 KB).
 * Pure: no DOM, testable in Node.
 */
import { bakeLut, lutToRgba8 } from "./bake";
import { adjustHash, type AdjustParams } from "./schema";
import { noteBake } from "./gradeStats";

export const LUT_CACHE_MAX = 8;
const cache = new Map<string, Uint8Array>();
let bakes = 0;

export interface LutEntry {
  hash: string;
  data: Uint8Array;
  /** 0 when the cache answered */
  bakeMs: number;
  cached: boolean;
}

export function getLut(a: AdjustParams): LutEntry {
  const hash = adjustHash(a);
  const hit = cache.get(hash);
  if (hit) {
    cache.delete(hash);
    cache.set(hash, hit); // most recent at the end
    return { hash, data: hit, bakeMs: 0, cached: true };
  }
  const t0 = performance.now();
  const data = lutToRgba8(bakeLut(a));
  const bakeMs = performance.now() - t0;
  bakes += 1;
  noteBake(bakeMs);
  cache.set(hash, data);
  if (cache.size > LUT_CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return { hash, data, bakeMs, cached: false };
}

export const lutCacheSize = (): number => cache.size;
export const lutBakeCount = (): number => bakes;

/** tests only */
export function clearLutCache(): void {
  cache.clear();
  bakes = 0;
}
