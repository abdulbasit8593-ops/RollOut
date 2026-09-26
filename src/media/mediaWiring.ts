/**
 * Wires the kernel media plane to the app (Phase 5, G1): the kernel may not
 * import storage/ or platform/, so the blob-store read and the file→URL
 * resolver are injected here, at module evaluation. `posterUrls.ts` imports
 * this file, so every existing importer of the poster hook is wired for free.
 *
 * It also builds THE app media scheduler (`mediaScheduler`, the media
 * standard R3): the pure kernel queue (src/kernel/media/scheduler.ts) with
 * the browser's frame and idle callbacks, the app's busy signal (an
 * interaction, a wheel / pinch gesture, the transport clock playing) and the
 * perf hooks (a `media.<kind>` span for a job of 4 ms or more, a
 * `mediaQueued` count per job). Job handlers register on it in later steps;
 * a job declared before its handler exists parks (stats().parked).
 */
import { configureUrlCache } from "../kernel/media/urlCache";
import { configureMediaService } from "../kernel/media/mediaService";
import { probeCache } from "../kernel/media/probeCache";
import { createMediaScheduler, type MediaScheduler, type SchedulerDeps } from "../kernel/media/scheduler";
import { clocks, type ReadClock } from "../kernel/media/playClock";
import { getStorage } from "../storage/storage";
import { toMediaSrc } from "../platform/platform";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { isGestureActive } from "../canvas/useGestures";
import { perf } from "../debug/perf";
import { gradeStats } from "./grade/gradeStats";

// readMany: ONE blob-store read for a batch; a host adapter without getMany reads key by key
configureUrlCache({
  readBlob: (key) => getStorage().getPoster(key),
  readMany: (keys) => {
    const s = getStorage();
    return s.getMany ? s.getMany(keys) : Promise.all(keys.map((k) => s.getPoster(k)));
  },
});

/** Disk path → something a <video>/<img> can load (asset protocol on Tauri, passthrough in the browser). */
export const fileUrl = (path: string): string => toMediaSrc(path, false);

/* ------------------------------------------------------------ the app media scheduler */

/** requestIdleCallback's deadline: a background job waits at most this long for an idle slice */
export const IDLE_TIMEOUT_MS = 2000;
/** where requestIdleCallback is missing (WKWebView on macOS, Node): a plain macrotask this late */
export const IDLE_FALLBACK_MS = 32;
/** where requestAnimationFrame is missing (Node): one frame's worth */
const RAF_FALLBACK_MS = 16;

/** the frame callback the scheduler's ONE flush per frame rides */
export function browserRaf(cb: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => cb());
  else setTimeout(cb, RAF_FALLBACK_MS);
}

/** the idle slice background jobs start in */
export function browserIdle(cb: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === "function") ric(() => cb(), { timeout: IDLE_TIMEOUT_MS });
  else setTimeout(cb, IDLE_FALLBACK_MS);
}

/** what the scheduler's deps are made of — the app's live sources, or fakes in tests */
export interface SchedulerEnv {
  raf(cb: () => void): void;
  idle(cb: () => void): void;
  now(): number;
  /** useApp.interacting (a drag / pan / zoom in flight) */
  interacting(): boolean;
  /** calls back whenever `interacting` changes, with the new value */
  watchInteracting(cb: (interacting: boolean) => void): () => void;
  /** a wheel / pinch gesture owns the viewport (useGestures) */
  gestureActive(): boolean;
  /** the Studio transport's clock (clocks.transport) */
  transport: Pick<ReadClock, "get" | "on">;
  span(label: string, ms: number): void;
  queued(): void;
}

/**
 * The scheduler's deps from an env (pure over the env; tested with fakes).
 * Busy = an interaction OR a gesture OR the transport playing. `watchBusy`
 * reports every moment one of them may have ended: `interacting` turning
 * false (a gesture drops `isGestureActive()` before it clears the flag) and
 * the transport clock's pause / ended — the scheduler re-checks `isBusy()`
 * itself, and listens only while it holds a job.
 */
export function schedulerDeps(env: SchedulerEnv): SchedulerDeps {
  return {
    raf: env.raf,
    idle: env.idle,
    now: env.now,
    isBusy: () => env.interacting() || env.gestureActive() || env.transport.get().playing,
    watchBusy(cb) {
      const offApp = env.watchInteracting((v) => {
        if (!v) cb();
      });
      const offClock = env.transport.on((e) => {
        if (e.type === "pause" || e.type === "ended") cb();
      });
      return () => {
        offApp();
        offClock();
      };
    },
    onSpan: env.span,
    onQueued: env.queued,
  };
}

/** the app's live sources */
export const appSchedulerEnv: SchedulerEnv = {
  raf: browserRaf,
  idle: browserIdle,
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  interacting: () => useApp.getState().interacting,
  watchInteracting: (cb) =>
    useApp.subscribe((s, prev) => {
      if (s.interacting !== prev.interacting) cb(s.interacting);
    }),
  gestureActive: isGestureActive,
  transport: clocks.transport,
  span: (label, ms) => perf.span(label, ms),
  queued: () => perf.count("mediaQueued"),
};

/** THE app media scheduler — every derived-media need (pictures, thumbs, grades, peaks, repairs) is declared here */
export const mediaScheduler: MediaScheduler = createMediaScheduler(schedulerDeps(appSchedulerEnv));

// poolNodes: the Studio feed reads the OPEN canvas (Phase 9, L1) — ctx.media.pool() for plugins;
// gradeStats: the FP1-3 colour pipeline's budgets (bake / frame / graded thumbs / GL contexts) for the Processes card;
// scheduler: the media queue's lanes (queued / running / parked) for stats() and the HUD's `media q`
configureMediaService({ fileUrl, probe: probeCache, poolNodes: () => canvasStore.getState().nodes, gradeStats, scheduler: mediaScheduler });
