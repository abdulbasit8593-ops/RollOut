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
 * `mediaQueued` count per job). A job declared before its handler exists
 * parks (stats().parked); `armMediaJobs()` — called once by the app shell —
 * registers the handlers (`picture`, `makeThumb`, `graded`, `posterRepair`,
 * `peaks` + its three makers `peaksWorker` / `peaksDecode` / `peaksBytes`),
 * keeps the scheduler's results honest (a URL the cache replaced or the
 * graded LRU revoked is forgotten, so the next need reads again) and arms
 * the thumbnail back-fill, so tests that merely import this file start no
 * media work.
 */
import { configureUrlCache } from "../kernel/media/urlCache";
import { configureMediaService } from "../kernel/media/mediaService";
import { probeCache } from "../kernel/media/probeCache";
import { createMediaScheduler, type MediaScheduler, type SchedulerDeps } from "../kernel/media/scheduler";
import { clocks, type ReadClock } from "../kernel/media/playClock";
import { getStorage } from "../storage/storage";
import { isTauri, toMediaSrc } from "../platform/platform";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { isGestureActive } from "../canvas/useGestures";
import { perf } from "../debug/perf";
import { gradeStats } from "./grade/gradeStats";
import { urlCache } from "../kernel/media/urlCache";
import { eventHub } from "../kernel/events/hub";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { thumbIndex } from "./thumbs/thumbIndex";
import { encodeThumb } from "./thumbs/encodeThumb";
import { gradedJobPrefix, makeThumbHandler, pictureHandler, pictureJobKey, type PictureJobDeps } from "./jobs/pictureJobs";
import { createThumbBackfill, type BackfillDeps, type ScreenSize } from "./jobs/backfill";
import { gradedHandler, type GradedJobDeps } from "./jobs/gradedJob";
import { posterRepairHandler, type PosterRepairDeps } from "./jobs/repairJob";
import { filePictureHandler, type FilePictureDeps } from "./jobs/filePictureJob";
import { appPeaksJobDeps, peaksBytesHandler, peaksDecodeHandler, peaksHandler, peaksWorkerHandler, refreshPeaksOf, retryDeferredPeaks, deferredPeaks } from "./jobs/peaksJob";
import { onGradedEvicted, peekGradedPoster, putGraded, releaseGraded, renderGradedUrl } from "./grade/thumbs";
import { THUMB_PREFIX } from "../kernel/media/pictureKeys";
import { storeThumb } from "./pictures";
import { repairVideoPoster } from "./repairPoster";
import { probeAndPoster } from "./probe";
import { storePicture } from "./pictures";
import { term } from "../plugins/terminal/store";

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

/* ------------------------------------------------------------ the jobs + the back-fill (armed by the app shell) */

/** what the picture jobs are made of in the app */
export const appPictureJobDeps: PictureJobDeps = {
  index: thumbIndex,
  urls: urlCache,
  read: (key) => getStorage().getPoster(key),
  encode: (blob, signal) => encodeThumb(blob, signal),
  storeThumb: (sourceKey, thumb) => storeThumb(sourceKey, thumb),
};

/** the canvas pane's size (the view the back-fill orders by); the window where the pane is not mounted */
function canvasScreen(): ScreenSize {
  if (typeof document !== "undefined") {
    const r = document.querySelector(".react-flow")?.getBoundingClientRect();
    if (r && r.width > 0 && r.height > 0) return { w: r.width, h: r.height };
  }
  if (typeof window !== "undefined") return { w: window.innerWidth, h: window.innerHeight };
  return { w: 1920, h: 1080 };
}

export const appBackfillDeps: BackfillDeps = {
  idle: browserIdle,
  on: (event, cb) => eventHub.on(event, () => cb()),
  nodes: () => canvasStore.getState().nodes,
  view: () => canvasStore.getState().viewport,
  screen: canvasScreen,
  pictureFrom: (n) => {
    const t = mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
    return t === "image" ? "self" : t === "video" ? "poster" : null;
  },
  index: thumbIndex,
  scheduler: mediaScheduler,
};

/** what the graded job is made of in the app: the one renderer, the in-memory LRU (I16), one render per frame */
export const appGradedJobDeps: GradedJobDeps = {
  frame: () => new Promise<void>((resolve) => browserRaf(resolve)),
  peek: peekGradedPoster,
  render: renderGradedUrl,
  put: putGraded,
  release: releaseGraded,
};

/** the poster repair in the app: repairPoster.ts (keeps a poster that decodes; else the clip's first frame, through storePicture) */
export const appPosterRepairDeps: PosterRepairDeps = {
  repair: (p) => repairVideoPoster(p),
};

/** the file picture job in the app: the asset protocol (Tauri only), the one probe, THE picture writer */
export const appFilePictureDeps: FilePictureDeps = {
  available: () => isTauri,
  srcOf: (path) => toMediaSrc(path),
  probe: (src, kind) => probeAndPoster(src, kind),
  has: async (key) => (await getStorage().hasKeys?.([key]))?.[0] ?? (await getStorage().getPoster(key)) !== null,
  store: storePicture,
  log: (m) => term.debug("media", m),
};

/**
 * The scheduler results a replaced URL makes stale (pure): a replaced source key (a poster primed with
 * `replace`) → its poster-tier picture and every graded result of it; a replaced thumbnail → the thumb-tier
 * picture of its source and every graded result of it. Keys are never split: the thumb prefix is stripped.
 */
export function staleOnUrlReplaced(key: string): string[] {
  if (key.startsWith(THUMB_PREFIX)) {
    const src = key.slice(THUMB_PREFIX.length);
    return [pictureJobKey(src, "thumb"), gradedJobPrefix(src)];
  }
  return [pictureJobKey(key, "poster"), gradedJobPrefix(key)];
}

let armed: (() => void) | null = null;

function registerPeaks(): (() => void)[] {
  // a waveform made for one need refreshes the deferred answers of the same media's other needs
  const deps = appPeaksJobDeps((h) => refreshPeaksOf(h, mediaScheduler, browserRaf));
  return [
    mediaScheduler.register(peaksHandler(deps)),
    mediaScheduler.register(peaksWorkerHandler(deps)),
    mediaScheduler.register(peaksDecodeHandler(deps)),
    mediaScheduler.register(peaksBytesHandler(deps)),
    // a worker that comes up after the cards mounted (the Python worker says hello: state "running"): the deferred disk files ask again
    eventHub.on("worker.statusChanged", (e) => {
      if ((e.payload as { state?: unknown } | undefined)?.state === "running") retryDeferredPeaks(deferredPeaks, mediaScheduler);
    }),
  ];
}

/**
 * Register the media jobs on THE scheduler (picture, makeThumb, graded,
 * posterRepair, filePicture, the peaks jobs), keep its results honest (media.urlReplaced, graded
 * evictions) and arm the thumbnail back-fill (canvas.opened /
 * studio.poolChanged → an idle scan). Once per app; a second call returns the
 * same disposer.
 */
export function armMediaJobs(): () => void {
  if (armed) return armed;
  const offs = [
    mediaScheduler.register(pictureHandler(appPictureJobDeps)),
    mediaScheduler.register(makeThumbHandler(appPictureJobDeps)),
    mediaScheduler.register(gradedHandler(appGradedJobDeps)),
    mediaScheduler.register(posterRepairHandler(appPosterRepairDeps)),
    mediaScheduler.register(filePictureHandler(appFilePictureDeps)),
    ...registerPeaks(),
    // a URL the cache replaced (and revoked) must not be handed out again: the next need reads the new one
    eventHub.on("media.urlReplaced", (e) => {
      const key = (e.payload as { key?: unknown } | undefined)?.key;
      if (typeof key === "string") for (const k of staleOnUrlReplaced(key)) mediaScheduler.invalidate(k);
    }),
    // a graded URL the LRU evicted is revoked: forget the result (a mounted card pins its key, so none is on screen)
    onGradedEvicted((key) => mediaScheduler.invalidate(key)),
  ];
  const backfill = createThumbBackfill(appBackfillDeps);
  const dispose = () => {
    backfill.dispose();
    for (const off of offs) off();
    armed = null;
  };
  armed = dispose;
  return dispose;
}
