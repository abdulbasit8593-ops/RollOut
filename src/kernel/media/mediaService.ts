/**
 * MediaService (Phase 5, P5.1/G12) — the one door to media for plugins and
 * agents: a handle in, a URL / a poster URL / facts out, plus the instruments
 * that make the seven golden rules checkable. A PROMOTION of existing code:
 * URLs come from the kernel URL cache (never revoked, one per key), file
 * paths from the injected `fileUrl` (the Tauri asset protocol — disk video
 * streams, it never enters JS memory for display), facts from the probe
 * cache (Task 4). The kernel imports neither storage/ nor platform/, so
 * `src/media/mediaWiring.ts` configures the singleton at module evaluation.
 */
import type { MediaHandle, MediaMeta } from "../protocol/media";
import { readyVideoPool, type PoolEntry, type PoolNode } from "./pool";
import { urlCache as defaultUrlCache, type UrlCache } from "./urlCache";
import { videoSlotStats } from "./videoSlots";
import { LANES, type Lane, type SchedulerStats } from "./scheduler";

export interface MediaStats {
  /** blob-store keys with a live object URL */
  urls: number;
  /** bytes behind the live URLs (+ registered foreign URLs) */
  blobBytesEstimate: number;
  /** object URLs minted outside the cache that registered themselves */
  foreignUrls: number;
  probeCacheHits: number;
  probeCacheMisses: number;
  /** URL cache answers from memory vs store reads — rule 5's instrument: a tab-switch loop adds hits only */
  urlCacheHits: number;
  urlCacheMisses: number;
  /** mounted <video> elements right now (on screen + offscreen) */
  activeVideoSlots: number;
  peakVideoSlots: number;
  /** FP1-3: the last LUT bake (ms; the budget is one frame) */
  gradeBakeMs: number;
  /** FP1-3: a moving average of one graded frame's draw cost (ms) */
  gradeFrameMs: number;
  /** FP1-3: graded thumbnails held in the in-memory LRU (never the blob store — I16) */
  gradedPosters: number;
  /** FP1-3: WebGL contexts the grade pipeline created — I17 says this reads ≤ 1 */
  gradeContexts: number;
  /** the media scheduler's queue: queued / running per lane, parked (no handler yet), done / failed / cancelled, flushes — zeros when unwired */
  scheduler: SchedulerStats;
}

/** a scheduler's stats with nothing in it (the unwired service) */
export function emptySchedulerStats(): SchedulerStats {
  const lanes = (): Record<Lane, number> => ({ io: 0, encode: 0, gpu: 0, decode: 0, worker: 0 });
  return { queued: lanes(), running: lanes(), parked: 0, done: 0, failed: 0, cancelled: 0, flushes: 0 };
}

/** the HUD's `media q` cell (pure): waiting jobs (queued + parked) / running jobs, every lane together */
export function mediaQueueTotals(s: SchedulerStats): { queued: number; running: number } {
  let queued = s.parked;
  let running = 0;
  for (const lane of LANES) {
    queued += s.queued[lane];
    running += s.running[lane];
  }
  return { queued, running };
}

/** the per-lane breakdown a tooltip shows (pure): "io 2/6 · encode 0/1 · … · parked 3" (queued/running per lane) */
export function describeMediaQueue(s: SchedulerStats): string {
  const lanes = LANES.map((lane) => `${lane} ${s.queued[lane]}/${s.running[lane]}`).join(" · ");
  return `${lanes} · parked ${s.parked} · done ${s.done} · failed ${s.failed} · cancelled ${s.cancelled}`;
}

/** the part of the scheduler the service reads (the app injects `mediaScheduler` from src/media/mediaWiring.ts) */
export interface SchedulerStatsSource {
  stats(): SchedulerStats;
}

/** What the grade pipeline (src/media/grade/gradeStats.ts) plugs in — the kernel never imports it. */
export interface GradeStatsView {
  bakeMs: number;
  frameMs: number;
  posters: number;
  contexts: number;
}

/** What the probe cache (Task 4) plugs in. */
export interface MediaProbeSource {
  meta(h: MediaHandle): Promise<MediaMeta | null>;
  stats(): { hits: number; misses: number };
}

export interface MediaServiceDeps {
  urlCache: UrlCache;
  /** disk path → a src a <video>/<img> can load */
  fileUrl: (path: string) => string;
  probe: MediaProbeSource | null;
  /** the live canvas nodes for pool() (Phase 9, L1) — the app injects `() => canvasStore.getState().nodes` */
  poolNodes: (() => readonly PoolNode[]) | null;
  /** FP1-3: the grade pipeline's counters (zeros when unwired) */
  gradeStats: (() => GradeStatsView) | null;
  /** the app media scheduler — its lanes ride stats().scheduler */
  scheduler: SchedulerStatsSource | null;
}

export interface MediaService {
  /** something a <video>/<img> can load, or null when the bytes are gone */
  url(h: MediaHandle): Promise<string | null>;
  /** the poster's URL: `poster:` keys as-is, `poster:<key>` for stored clips, the probe cache for files */
  posterUrl(h: MediaHandle): Promise<string | null>;
  /** facts from the probe cache (files) — null when never probed */
  meta(h: MediaHandle): Promise<MediaMeta | null>;
  /** the Studio feed (Phase 9, L1): every READY video of the OPEN canvas as { nodeId, nodeType, name, handle, meta } — [] when unwired */
  pool(): PoolEntry[];
  stats(): MediaStats;
  configure(d: Partial<MediaServiceDeps>): void;
}

export function createMediaService(deps: Partial<MediaServiceDeps> = {}): MediaService {
  const d: MediaServiceDeps = {
    urlCache: deps.urlCache ?? defaultUrlCache,
    fileUrl: deps.fileUrl ?? ((p) => p),
    probe: deps.probe ?? null,
    poolNodes: deps.poolNodes ?? null,
    gradeStats: deps.gradeStats ?? null,
    scheduler: deps.scheduler ?? null,
  };
  const svc: MediaService = {
    configure(patch) {
      Object.assign(d, patch);
    },
    async url(h) {
      switch (h.src) {
        case "blob":
          return d.urlCache.get(h.key);
        case "file":
          return d.fileUrl(h.path);
        case "ephemeral":
          return h.url;
      }
    },
    async posterUrl(h) {
      if (h.src === "blob") {
        if (h.key.startsWith("poster:")) return d.urlCache.get(h.key);
        const nested = await d.urlCache.get(`poster:${h.key}`); // the genvid convention: poster:genvid:<id>
        if (nested) return nested;
      }
      if (h.src === "ephemeral") return null;
      const meta = await svc.meta(h);
      return meta?.posterKey ? d.urlCache.get(meta.posterKey) : null;
    },
    meta: (h) => (d.probe ? d.probe.meta(h) : Promise.resolve(null)),
    pool: () => readyVideoPool(d.poolNodes?.() ?? []),
    stats() {
      const u = d.urlCache.stats();
      const p = d.probe?.stats() ?? { hits: 0, misses: 0 };
      const v = videoSlotStats();
      const g = d.gradeStats?.() ?? { bakeMs: 0, frameMs: 0, posters: 0, contexts: 0 };
      return {
        urls: u.urls,
        blobBytesEstimate: u.blobBytesEstimate,
        foreignUrls: u.foreignUrls,
        probeCacheHits: p.hits,
        probeCacheMisses: p.misses,
        urlCacheHits: u.hits,
        urlCacheMisses: u.misses,
        activeVideoSlots: v.active,
        peakVideoSlots: v.peak,
        gradeBakeMs: g.bakeMs,
        gradeFrameMs: g.frameMs,
        gradedPosters: g.posters,
        gradeContexts: g.contexts,
        scheduler: d.scheduler?.stats() ?? emptySchedulerStats(),
      };
    },
  };
  return svc;
}

/** The app singleton — wired by src/media/mediaWiring.ts. */
export const mediaService: MediaService = createMediaService();
export const configureMediaService = (d: Partial<MediaServiceDeps>): void => mediaService.configure(d);
