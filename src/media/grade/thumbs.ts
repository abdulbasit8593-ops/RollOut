/**
 * Graded pictures (FP1-3, I16): a card whose node carries an effective grade
 * shows its picture THROUGH the grade — rendered once by the one renderer,
 * offscreen, kept as an object URL in an in-memory LRU of 200. Nothing here
 * touches the blob store: the stored bytes never change, the URLs are
 * registered as foreign so the media stats count them, eviction revokes.
 * A card falls back to its plain picture while the render is in flight, when
 * WebGL2 is missing, or when the picture is a foreign origin without CORS.
 *
 * Two doors share the one LRU:
 * - the `graded` job of the media scheduler (src/media/jobs/gradedJob.ts —
 *   the card media standard): the TIER's picture rendered at the tier's edge
 *   (`GRADE_EDGE` — 480 for a thumbnail, 1280 for a poster), one render per
 *   frame on the gpu lane, never started while a gesture or playback is busy;
 *   its LRU key is the job key, and an eviction tells the scheduler
 *   (`onGradedEvicted`) so a later need renders again instead of reading a
 *   revoked URL;
 * - `renderGradedPoster` — the cards that still grade their 1280 poster
 *   themselves (`useGradedPoster`), until the node shell moves them onto the
 *   job.
 *
 * `createThumbCache` is the pure LRU (unit-tested); the module singleton
 * below binds it to the renderer and the URL cache.
 */
import { urlCache } from "../../kernel/media/urlCache";
import { crossOriginFor, fitSize, getGradeRenderer } from "./renderer";
import { adjustHash, type AdjustParams } from "./schema";
import { setGradedPosters } from "./gradeStats";

export const THUMB_MAX = 200;
/**
 * The longest edge a graded picture is rendered at, per tier: a card's
 * thumbnail tier is graded at the thumbnail's own 480 px (tiers.ts
 * THUMB_EDGE), the poster tier (deep zoom, the legacy card path) at the
 * poster's 1280 px (probe.ts POSTER_MAX) — a graded copy is never larger
 * than the picture it grades, and never the smaller of the two.
 */
export const GRADE_EDGE = Object.freeze({ thumb: 480, poster: 1280 } as const);
export type GradeTier = keyof typeof GRADE_EDGE;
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
export function createThumbCache(max: number, release: (url: string, key: string) => void): ThumbCache {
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
      if (old !== undefined && old !== url) release(old, key);
      map.delete(key);
      map.set(key, url);
      if (map.size > max) {
        for (const k of [...map.keys()]) {
          if (map.size <= max) break;
          if (pins.has(k)) continue;
          const gone = map.get(k)!;
          map.delete(k);
          release(gone, k);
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
      const all = [...map];
      map.clear();
      for (const [k, url] of all) release(url, k);
      pins.clear();
      notify();
    },
  };
}

const evictListeners = new Set<(key: string) => void>();
const thumbs = createThumbCache(THUMB_MAX, (url, key) => {
  urlCache.releaseForeign(SCOPE, url);
  if (thumbs.has(key)) return; // a re-put of the same key: nothing left
  for (const cb of [...evictListeners]) cb(key);
});
const inflight = new Map<string, Promise<string | null>>();

/** the legacy card key (useGradedPoster): the grade's hash + the poster URL */
export const thumbKey = (posterUrl: string, a: AdjustParams): string => `${adjustHash(a)} ${posterUrl}`;

/** the graded picture's URL if it is already rendered (touches recency) */
export function peekGradedPoster(key: string): string | null {
  return thumbs.peek(key);
}

export const subscribeGradedPosters = (cb: () => void): (() => void) => thumbs.subscribe(cb);
export const gradedPosterCount = (): number => thumbs.size();
/** a mounted card holds its key for as long as it shows it; returns the unpin */
export function pinGradedPoster(key: string): () => void {
  thumbs.pin(key);
  return () => thumbs.unpin(key);
}

/** an entry left the LRU (evicted or cleared; its URL is revoked) — the scheduler forgets the result that named it */
export function onGradedEvicted(cb: (key: string) => void): () => void {
  evictListeners.add(cb);
  return () => void evictListeners.delete(cb);
}

/** keep a rendered picture under `key` (the graded job's key) */
export function putGraded(key: string, url: string, bytes: number): void {
  thumbs.put(key, url, bytes);
  setGradedPosters(thumbs.size());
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

/**
 * Render a picture through the grade at `edge` (never upscaled): a fresh
 * object URL registered as foreign, NOT yet in the LRU (the caller keeps it
 * with `putGraded`, or releases it with `releaseGraded`). Null = show the
 * plain picture (no WebGL2, headless, a tainted or undecodable source).
 */
export async function renderGradedUrl(srcUrl: string, a: AdjustParams, edge: number): Promise<{ url: string; bytes: number } | null> {
  const r = getGradeRenderer();
  if (!r || typeof document === "undefined") return null;
  const img = await loadImage(srcUrl);
  if (!img || !img.naturalWidth) return null;
  const [w, h] = fitSize(img.naturalWidth, img.naturalHeight, edge);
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
  return { url, bytes: blob.size };
}

/** give back a rendered URL that was never kept (its need went away mid-render) */
export function releaseGraded(url: string): void {
  urlCache.releaseForeign(SCOPE, url);
}

/** the legacy card path: render (or fetch from the LRU) the 1280 poster through the grade; null = show the plain poster */
export function renderGradedPoster(posterUrl: string, a: AdjustParams): Promise<string | null> {
  const key = thumbKey(posterUrl, a);
  const hit = thumbs.peek(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = (async (): Promise<string | null> => {
    const out = await renderGradedUrl(posterUrl, a, GRADE_EDGE.poster);
    if (!out) return null;
    putGraded(key, out.url, out.bytes);
    return out.url;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** tests only */
export function clearGradedPosters(): void {
  thumbs.clear();
  setGradedPosters(0);
}
