/**
 * The URL cache (Phase 5, G1/G2) — the memoization `media/posterUrls.ts`
 * held since day one, promoted into the kernel: ONE object URL per blob-store
 * key per session, shared by every tab. URLs are kept for the app's lifetime
 * on purpose (revoking on unmount would force a storage re-read plus a new URL
 * every time a card leaves LOD, a pile, or a tab) — that never-revoke rule is
 * why the app feels instant. The two things the cache needs from the app are
 * INJECTED (the kernel may import neither storage/ nor platform/):
 *   readBlob(key)  — the blob store read (getStorage().getPoster)
 *   readMany(keys) — optional: several keys in ONE store read (getStorage().getMany);
 *                    without it `getMany` falls back to one readBlob per key
 * `src/media/mediaWiring.ts` does the injection at module evaluation.
 *
 * Instruments: `media.urlMinted {key, bytes}` on the FIRST mint of a key,
 * `media.urlReplaced {key}` when `prime(replace)` swapped (and revoked) a URL
 * mounted consumers may hold; `stats()` = { urls, blobBytesEstimate,
 * foreignUrls, hits, misses } — a key whose bytes are absent is remembered
 * as missing (one miss, not one per read) until something primes it. Foreign minters (the
 * Library editor's un-taint cache, the browser-mode file URLs, drop URLs)
 * register here so they are counted; they stay never-revoked unless their
 * owner releases them (bounded scratch caches do).
 */
import { eventHub, type EventHub } from "../events/hub";

export interface UrlCacheDeps {
  readBlob(key: string): Promise<Blob | null>;
  /** several keys in one store read, in order, null for a missing key */
  readMany?(keys: readonly string[]): Promise<(Blob | null)[]>;
}

export interface UrlCacheStats {
  /** blob-store keys with a live object URL */
  urls: number;
  /** bytes behind those URLs (blob.size at mint) + registered foreign bytes */
  blobBytesEstimate: number;
  /** object URLs minted outside the cache that registered themselves */
  foreignUrls: number;
  /** how often `get` answered from the map (a tab switch must only add hits) */
  hits: number;
  /** how often `get` had to read the blob store */
  misses: number;
}

export interface UrlCache {
  /** key → object URL; memoized, concurrent reads de-duplicated; null when the key is missing */
  get(key: string): Promise<string | null>;
  /**
   * `get` for several keys at once: the keys the cache does not know yet are
   * read in ONE store read (`readMany`); hits, known-missing keys and reads
   * already in flight are answered as `get` answers them and counted the same.
   * Results keep the order of `keys`.
   */
  getMany(keys: readonly string[]): Promise<(string | null)[]>;
  /** synchronous peek — null until get/prime ran */
  peek(key: string): string | null;
  /** register a URL for bytes you already hold (no store read). `replace` revokes the orphaned URL. */
  prime(key: string, blob: Blob, replace?: boolean): string | null;
  has(key: string): boolean;
  /** count an object URL minted elsewhere (never revoked by the cache) */
  registerForeign(scope: string, url: string, bytes?: number): void;
  /** the owner is done with a foreign URL: revoke + uncount */
  releaseForeign(scope: string, url: string): void;
  stats(): UrlCacheStats;
  /** tests: forget everything (revokes nothing — URLs are cheap, tests are short) */
  reset(): void;
}

/** Object URLs need the URL API (browsers, Node ≥ 16.7); elsewhere the cache stays empty. */
function mint(blob: Blob): string | null {
  return typeof URL !== "undefined" && typeof URL.createObjectURL === "function" ? URL.createObjectURL(blob) : null;
}
function revoke(url: string): void {
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

export function createUrlCache(deps: Partial<UrlCacheDeps> = {}, opts: { hub?: EventHub } = {}): UrlCache & { configure(d: UrlCacheDeps): void } {
  const hub = opts.hub ?? eventHub;
  let readBlob: UrlCacheDeps["readBlob"] | null = deps.readBlob ?? null;
  let readMany: UrlCacheDeps["readMany"] | null = deps.readMany ?? null;
  const urls = new Map<string, string>();
  const bytes = new Map<string, number>();
  const inflight = new Map<string, Promise<string | null>>();
  const foreign = new Map<string, number>(); // `${scope} ${url}` → bytes
  const missing = new Set<string>(); // keys whose bytes were absent — answered without a store read until primed
  let hits = 0;
  let misses = 0;

  const store = (key: string, blob: Blob): string | null => {
    const url = mint(blob);
    if (!url) return null;
    const first = !urls.has(key);
    urls.set(key, url);
    bytes.set(key, blob.size);
    if (first) hub.emit("media.urlMinted", { key, bytes: blob.size });
    return url;
  };

  /** a finished store read: a prime that landed while it ran wins (never overwrite fresher bytes with the old ones) */
  const settle = (key: string, blob: Blob | null): string | null => {
    const primed = urls.get(key);
    if (primed) return primed;
    if (!blob) {
      missing.add(key);
      return null;
    }
    return store(key, blob);
  };

  /** memory answers (hit, known-missing, in flight) or undefined when the store must be read */
  const known = (key: string): Promise<string | null> | undefined => {
    const hit = urls.get(key);
    if (hit) {
      hits++;
      return Promise.resolve(hit);
    }
    if (missing.has(key)) {
      hits++; // a known-absent key is answered from memory: a tab switch must not re-read it
      return Promise.resolve(null);
    }
    return inflight.get(key);
  };

  const unwired = (): Error => new Error("urlCache is not wired: import src/media/mediaWiring.ts (posterUrls does) before reading blob URLs");

  const cache: UrlCache & { configure(d: UrlCacheDeps): void } = {
    configure(d) {
      readBlob = d.readBlob;
      readMany = d.readMany ?? null;
    },
    async get(key) {
      const mem = known(key);
      if (mem) return mem;
      if (!readBlob) throw unwired();
      misses++;
      const read = readBlob;
      const p = read(key)
        .then((blob) => settle(key, blob))
        .finally(() => {
          if (inflight.get(key) === p) inflight.delete(key);
        });
      inflight.set(key, p);
      return p;
    },
    async getMany(keys) {
      const out: Promise<string | null>[] = [];
      const toRead: string[] = [];
      const queued = new Set<string>(); // a key listed twice is read once
      for (const key of keys) {
        const mem = known(key);
        if (mem) {
          out.push(mem);
          continue;
        }
        if (!queued.has(key)) {
          queued.add(key);
          toRead.push(key);
          misses++;
        } // a duplicate rides the first one's read uncounted, as a concurrent `get` joins a read in flight
        out.push(Promise.resolve(null)); // placeholder, replaced below
      }
      if (toRead.length > 0) {
        const many = readMany;
        const one = readBlob;
        const batch = many ? many(toRead) : one ? Promise.all(toRead.map((k) => one(k))) : null;
        if (!batch) throw unwired();
        const perKey = new Map<string, Promise<string | null>>();
        toRead.forEach((key, i) => {
          const p: Promise<string | null> = batch
            .then((blobs) => settle(key, blobs[i] ?? null))
            .finally(() => {
              if (inflight.get(key) === p) inflight.delete(key);
            });
          inflight.set(key, p);
          perKey.set(key, p);
        });
        keys.forEach((key, i) => {
          const p = perKey.get(key);
          if (p) out[i] = p;
        });
      }
      return Promise.all(out);
    },
    peek: (key) => urls.get(key) ?? null,
    prime(key, blob, replace = false) {
      const old = urls.get(key);
      if (old && !replace) return old;
      missing.delete(key);
      inflight.delete(key); // a read racing this prime must not overwrite it with the OLD bytes
      if (old) revoke(old); // G2: a replaced key must not orphan its previous URL
      const url = store(key, blob);
      if (old) hub.emit("media.urlReplaced", { key }); // mounted consumers re-resolve (usePosterUrl subscribes)
      return url;
    },
    has: (key) => urls.has(key),
    registerForeign(scope, url, size = 0) {
      foreign.set(`${scope} ${url}`, size);
    },
    releaseForeign(scope, url) {
      const k = `${scope} ${url}`;
      if (!foreign.has(k)) return;
      foreign.delete(k);
      revoke(url);
    },
    stats() {
      let total = 0;
      for (const b of bytes.values()) total += b;
      for (const b of foreign.values()) total += b;
      return { urls: urls.size, blobBytesEstimate: total, foreignUrls: foreign.size, hits, misses };
    },
    reset() {
      urls.clear();
      bytes.clear();
      inflight.clear();
      foreign.clear();
      missing.clear();
      hits = 0;
      misses = 0;
    },
  };
  return cache;
}

/** The app singleton — wired by src/media/mediaWiring.ts. Tests build their own with createUrlCache({ readBlob }). */
export const urlCache = createUrlCache();
export const configureUrlCache = (d: UrlCacheDeps): void => urlCache.configure(d);
