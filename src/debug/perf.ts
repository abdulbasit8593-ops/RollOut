/**
 * The performance sampler behind the debug HUD (2026-09-18). One
 * requestAnimationFrame loop measures the frame rate and the frame times;
 * counters record how often the stores and the event hub fire; a
 * PerformanceObserver (when the browser has it) records long tasks — the
 * moments the main thread was blocked for more than 50 ms, which is what a
 * "laggy" feel is made of. The maths is pure (`FrameStats`, tested); the
 * DOM parts are guarded so tests and headless code can import this module.
 */

export interface FrameStats {
  /** frames in the last second */
  fps: number;
  /** average frame time in the last second, ms */
  avgMs: number;
  /** the longest frame of the last second, ms */
  maxMs: number;
  /** frames over 33 ms in the last second (a visible hitch each) */
  slow: number;
}

/** pure: fold frame durations (ms) of one second into the stats */
export function foldFrames(durations: readonly number[]): FrameStats {
  if (durations.length === 0) return { fps: 0, avgMs: 0, maxMs: 0, slow: 0 };
  let sum = 0;
  let max = 0;
  let slow = 0;
  for (const d of durations) {
    sum += d;
    if (d > max) max = d;
    if (d > 33) slow++;
  }
  return { fps: durations.length, avgMs: sum / durations.length, maxMs: max, slow };
}

export interface PerfSnapshot extends FrameStats {
  /** long tasks (> 50 ms) in the last second, and the longest of them */
  longTasks: number;
  longestTaskMs: number;
  /** counters per second */
  storeUpdates: number;
  hubEvents: number;
  saves: number;
  /** JS heap, MB (Chromium only; 0 elsewhere) */
  heapMb: number;
  /** DOM elements */
  domNodes: number;
  /** mounted <video> / <audio> elements (decoders) */
  mediaElements: number;
  /** 2026-09-20: how late the 100 ms heartbeat timer fired at worst in the last second — main-thread time taken by JS / layout / paint.
   *  Low with a low fps = the GPU / compositor is the bottleneck (images, filters); high = JavaScript is. */
  busyMs: number;
  /** the moment of this snapshot */
  at: number;
}

interface Counters {
  storeUpdates: number;
  hubEvents: number;
  saves: number;
}

const EMPTY: PerfSnapshot = { fps: 0, avgMs: 0, maxMs: 0, slow: 0, longTasks: 0, longestTaskMs: 0, storeUpdates: 0, hubEvents: 0, saves: 0, heapMb: 0, domNodes: 0, mediaElements: 0, busyMs: 0, at: 0 };
const HEARTBEAT_MS = 100;

/**
 * The live sampler: `start()` once (idempotent), `subscribe` for a snapshot
 * every second, `count()` from anywhere (the stores, the hub, the autosave).
 */
export class PerfSampler {
  private frames: number[] = [];
  private last = -1; // -1 = no frame seen yet (a frame at t = 0 is a real frame)
  private raf = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private counters: Counters = { storeUpdates: 0, hubEvents: 0, saves: 0 };
  private longTasks: number[] = [];
  private lateness: number[] = [];
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private observer: PerformanceObserver | null = null;
  private listeners = new Set<(s: PerfSnapshot) => void>();
  snapshot: PerfSnapshot = EMPTY;
  running = false;

  count(what: keyof Counters, n = 1): void {
    this.counters[what] += n;
  }

  /** feed one frame boundary (the rAF loop calls this; tests call it by hand) */
  frame(now: number): void {
    if (this.last >= 0) this.frames.push(now - this.last);
    this.last = now;
  }

  /** feed one heartbeat's lateness, ms (the timer calls this; tests call it by hand) */
  late(ms: number): void {
    this.lateness.push(Math.max(0, ms));
  }

  /** fold the last second into a snapshot (tests call it by hand) */
  tick(now: number, env?: { heapMb?: number; domNodes?: number; mediaElements?: number }): PerfSnapshot {
    const stats = foldFrames(this.frames);
    this.frames = [];
    const snap: PerfSnapshot = {
      ...stats,
      longTasks: this.longTasks.length,
      longestTaskMs: this.longTasks.reduce((m, d) => (d > m ? d : m), 0),
      storeUpdates: this.counters.storeUpdates,
      hubEvents: this.counters.hubEvents,
      saves: this.counters.saves,
      heapMb: env?.heapMb ?? 0,
      domNodes: env?.domNodes ?? 0,
      mediaElements: env?.mediaElements ?? 0,
      busyMs: this.lateness.reduce((m, d) => (d > m ? d : m), 0),
      at: now,
    };
    this.longTasks = [];
    this.lateness = [];
    this.counters = { storeUpdates: 0, hubEvents: 0, saves: 0 };
    this.snapshot = snap;
    for (const l of [...this.listeners]) l(snap);
    return snap;
  }

  subscribe(cb: (s: PerfSnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  start(): void {
    if (this.running || typeof window === "undefined") return;
    this.running = true;
    const loop = (now: number) => {
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    let due = performance.now() + HEARTBEAT_MS;
    this.heartbeat = setInterval(() => {
      const now = performance.now();
      this.late(now - due);
      due = now + HEARTBEAT_MS;
    }, HEARTBEAT_MS);
    this.timer = setInterval(() => {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      this.tick(performance.now(), {
        heapMb: mem ? mem.usedJSHeapSize / 1048576 : 0,
        domNodes: document.getElementsByTagName("*").length,
        mediaElements: document.querySelectorAll("video, audio").length,
      });
    }, 1000);
    try {
      if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
        this.observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) this.longTasks.push(e.duration);
        });
        this.observer.observe({ entryTypes: ["longtask"] });
      }
    } catch {
      this.observer = null;
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.raf);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.lateness = [];
    this.observer?.disconnect();
    this.observer = null;
    this.frames = [];
    this.last = -1;
  }
}

export const perf = new PerfSampler();
