/**
 * Graded thumbnails (FP1-3, I16): a card whose node carries an effective
 * grade shows its poster THROUGH the grade — rendered once by the one
 * renderer, offscreen, from the poster image at ≤ 512 px, kept as an object
 * URL in an in-memory LRU of 200 keyed `hash(adjust) + poster URL`. Nothing
 * here touches the blob store: the stored bytes never change, the URLs are
 * registered as foreign so the media stats count them, eviction revokes.
 * A card falls back to its plain poster while the render is in flight, when
 * WebGL2 is missing, or when the poster is a foreign origin without CORS.
 *
 * `createThumbCache` is the pure LRU (unit-tested); the module singleton
 * below binds it to the renderer and the URL cache.
 */
import { urlCache } from "../../kernel/media/urlCache";
import { crossOriginFor, fitSize, getGradeRenderer } from "./renderer";
import { adjustHash, type AdjustParams } from "./schema";
import { setGradedPosters } from "./gradeStats";

export const THUMB_MAX = 200;
/** the longest edge of a graded thumbnail — cards are far smaller than this */
export const THUMB_EDGE = 1280; // FP2-0: posters are 1280 px now — the graded copy must not be the smaller of the two
const SCOPE = "grade-thumb";

export interface ThumbCache {
  peek(key: string): string | null;
  put(key: string, url: string, bytes: number): void;
  has(key: string): boolean;
  size(): number;
  /** a mounted card holds its key: a pinned entry is never evicted (nor its URL revoked under a live <img>) */
  pin(key: string): void;
  unpin(key: string): void;
  pinned(key: string): boolean;
  subscribe(cb: () => void): () => void;
  clear(): void;
}

/**
 * An LRU of object URLs: `release` runs for every URL that leaves (eviction
 * or clear). Eviction skips PINNED keys (the cards showing them) — without
 * pins the two-hundred-and-first commit of a session evicted a key some
 * mounted card still displayed, the card fell back to its plain poster and
 * nothing ever re-rendered it (review R2). More than `max` pinned entries
 * simply let the cache grow until they unpin.
 */
export function createThumbCache(max: number, release: (url: string) => void): ThumbCache {
  const map = new Map<string, string>();
  const pins = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const cb of [...listeners]) cb();
  };
  return {
    peek(key) {
      const hit = map.get(key);
      if (hit === undefined) return null;
      map.delete(key);
      map.set(key, hit); // most recent at the end
      return hit;
    },
    put(key, url) {
      const old = map.get(key);
      if (old !== undefined && old !== url) release(old);
      map.delete(key);
      map.set(key, url);
      if (map.size > max) {
        for (const k of [...map.keys()]) {
          if (map.size <= max) break;
          if (pins.has(k)) continue;
          release(map.get(k)!);
          map.delete(k);
        }
      }
      notify();
    },
    has: (key) => map.has(key),
    size: () => map.size,
    pin(key) {
      pins.set(key, (pins.get(key) ?? 0) + 1);
    },
    unpin(key) {
      const n = (pins.get(key) ?? 0) - 1;
      if (n <= 0) pins.delete(key);
      else pins.set(key, n);
    },
    pinned: (key) => pins.has(key),
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    clear() {
      for (const url of map.values()) release(url);
      map.clear();
      pins.clear();
      notify();
    },
  };
}

const thumbs = createThumbCache(THUMB_MAX, (url) => urlCache.releaseForeign(SCOPE, url));
const inflight = new Map<string, Promise<string | null>>();

export const thumbKey = (posterUrl: string, a: AdjustParams): string => `${adjustHash(a)} ${posterUrl}`;

/** the graded thumbnail's URL if it is already rendered (touches recency) */
export function peekGradedPoster(key: string): string | null {
  return thumbs.peek(key);
}

export const subscribeGradedPosters = (cb: () => void): (() => void) => thumbs.subscribe(cb);
export const gradedPosterCount = (): number => thumbs.size();
/** a mounted card holds its thumbnail key for as long as it shows it; returns the unpin */
export function pinGradedPoster(key: string): () => void {
  thumbs.pin(key);
  return () => thumbs.unpin(key);
}

/** an <img> the renderer can read: same-origin as is, a foreign origin through CORS (null when it will not load) */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const cors = crossOriginFor(url);
    if (cors) img.crossOrigin = cors;
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** render (or fetch from the LRU) the poster through the grade; null = show the plain poster */
export function renderGradedPoster(posterUrl: string, a: AdjustParams): Promise<string | null> {
  const key = thumbKey(posterUrl, a);
  const hit = thumbs.peek(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = (async (): Promise<string | null> => {
    const r = getGradeRenderer();
    if (!r || typeof document === "undefined") return null;
    const img = await loadImage(posterUrl);
    if (!img || !img.naturalWidth) return null;
    const [w, h] = fitSize(img.naturalWidth, img.naturalHeight, THUMB_EDGE);
    const pixels = r.renderToImageData(img, a, w, h);
    if (!pixels) return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.putImageData(pixels, 0, 0);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.registerForeign(SCOPE, url, blob.size);
    thumbs.put(key, url, blob.size);
    setGradedPosters(thumbs.size());
    return url;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** tests only */
export function clearGradedPosters(): void {
  thumbs.clear();
  setGradedPosters(0);
}
