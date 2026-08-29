/**
 * The probe cache (Phase 5, P5.2/G3/G4). Probing is deterministic — the same
 * bytes give the same duration, size, poster — so its result is cached under
 * `path + size + mtime` in the kernel database (`broll-kernel/probeCache`).
 * A hit hydrates a card WITHOUT touching a decoder; re-dropping a 500-file
 * folder becomes near-instant. Posters of dropped files are content-keyed
 * (`poster:h:<hash>`), so every node of the same file shares one poster
 * record and one object URL (rule 7: written once, by design).
 *
 * Instruments: `media.probeCached {cacheKey, posterKey, nodeId?}` on every
 * hit; `stats()` = { hits, misses } (misses = probes that had to run).
 *
 * Key caveats (by design, documented): a file rewritten in place with the same
 * length AND a preserved mtime (`cp -p`, `rsync --times`) serves the old
 * facts until it is re-saved; symlinks/junctions are two paths, two records;
 * a filesystem that reports no mtime keys on size alone.
 */
import { openKernelDb, KERNEL_STORES } from "../services/kernelDb";
import { eventHub, type EventHub } from "../events/hub";
import type { MediaHandle, MediaMeta } from "../protocol/media";
import type { MediaProbeSource } from "./mediaService";

export interface ProbeCacheRecord {
  meta: MediaMeta;
  /** the content-keyed poster in the blob store */
  posterKey: string;
  cachedAt: number;
}

/** One file, one spelling: forward slashes, a lower-cased drive letter (protocol/media.ts asks for this before building a handle). */
export function canonicalPath(path: string): string {
  const p = path.replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(p) ? p[0].toLowerCase() + p.slice(1) : p;
}

/** cyrb53 — a fast, deterministic 53-bit string hash (hex). Not cryptographic; it keys a cache. */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function probeCacheKey(path: string, size: number, mtime: number): string {
  return hashString(`${canonicalPath(path)}|${size}|${mtime}`);
}

/** The shared poster key for a cached file. */
export function contentPosterKey(cacheKey: string): string {
  return `poster:h:${cacheKey}`;
}

export interface ProbeCacheStore {
  get(key: string): Promise<ProbeCacheRecord | undefined>;
  put(key: string, rec: ProbeCacheRecord): Promise<void>;
  delete(key: string): Promise<void>;
  /** canonical path → cache key, so `meta(fileHandle)` answers across sessions */
  getPath(path: string): Promise<string | undefined>;
  putPath(path: string, cacheKey: string): Promise<void>;
}

export interface ProbeCache extends MediaProbeSource {
  /** null = never probed (a miss is counted). A hit emits media.probeCached. */
  lookup(path: string, size: number, mtime: number, ctx?: { nodeId?: string }): Promise<(ProbeCacheRecord & { cacheKey: string }) | null>;
  remember(path: string, size: number, mtime: number, rec: Omit<ProbeCacheRecord, "cachedAt">): Promise<string>;
  /** a record whose poster is gone (a partial reset) — drop it so the next drop probes again */
  forget(cacheKey: string): Promise<void>;
  /** tests */
  reset(): void;
}

/** The kernel database as the store (the default). */
export function kernelDbStore(): ProbeCacheStore {
  const PATH = "path:"; // the path index lives in the same store under a prefixed key (values are cache keys)
  return {
    async get(key) {
      return (await (await openKernelDb()).get(KERNEL_STORES.probeCache, key)) as ProbeCacheRecord | undefined;
    },
    async put(key, rec) {
      await (await openKernelDb()).put(KERNEL_STORES.probeCache, rec, key);
    },
    async delete(key) {
      await (await openKernelDb()).delete(KERNEL_STORES.probeCache, key);
    },
    async getPath(path) {
      return (await (await openKernelDb()).get(KERNEL_STORES.probeCache, PATH + path)) as string | undefined;
    },
    async putPath(path, cacheKey) {
      await (await openKernelDb()).put(KERNEL_STORES.probeCache, cacheKey, PATH + path);
    },
  };
}

export function createProbeCache(deps: { store?: ProbeCacheStore; hub?: EventHub; now?: () => number } = {}): ProbeCache {
  const store = deps.store ?? kernelDbStore();
  const hub = deps.hub ?? eventHub;
  const now = deps.now ?? (() => Date.now());
  let hits = 0;
  let misses = 0;
  /** path → cache key, learned this session (so meta(fileHandle) can answer without size/mtime) */
  const byPath = new Map<string, string>();

  return {
    async lookup(path, size, mtime, ctx) {
      const cacheKey = probeCacheKey(path, size, mtime);
      const rec = await store.get(cacheKey);
      if (!rec) {
        misses++;
        return null;
      }
      hits++;
      byPath.set(canonicalPath(path), cacheKey);
      hub.emit("media.probeCached", { cacheKey, posterKey: rec.posterKey, nodeId: ctx?.nodeId }, ctx?.nodeId ? { nodeId: ctx.nodeId } : undefined);
      return { ...rec, cacheKey };
    },
    async remember(path, size, mtime, rec) {
      const cacheKey = probeCacheKey(path, size, mtime);
      await store.put(cacheKey, { ...rec, cachedAt: now() });
      const c = canonicalPath(path);
      byPath.set(c, cacheKey);
      await store.putPath(c, cacheKey);
      return cacheKey;
    },
    async forget(cacheKey) {
      await store.delete(cacheKey);
      for (const [c, k] of byPath) if (k === cacheKey) byPath.delete(c);
    },
    async meta(h: MediaHandle) {
      if (h.src !== "file") return null;
      const c = canonicalPath(h.path);
      const key = byPath.get(c) ?? (await store.getPath(c));
      if (!key) return null;
      byPath.set(c, key);
      return (await store.get(key))?.meta ?? null;
    },
    stats: () => ({ hits, misses }),
    reset() {
      hits = 0;
      misses = 0;
      byPath.clear();
    },
  };
}

/** The app singleton (kernel database). Tests build their own with an in-memory store. */
export const probeCache: ProbeCache = createProbeCache();
