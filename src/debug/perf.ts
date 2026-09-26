/**
 * The performance sampler behind the debug HUD (2026-09-18). One
 * requestAnimationFrame loop measures the frame rate and the frame times;
 * counters record how often the stores and the event hub fire; a
 * PerformanceObserver (when the browser has it) records long tasks — the
 * moments the main thread was blocked for more than 50 ms, which is what a
 * "laggy" feel is made of. The maths is pure (`FrameStats`, tested); the
 * DOM parts are guarded so tests and headless code can import this module.
 *
 * The COUNTERS are declared ONCE, here (`COUNTERS`): the HUD shows them per
 * second, the bench (scripts/perf/) and the smoke read their running totals
 * through `window.__bcvPerf` (read-only numbers; installed at module load, so
 * a production build carries it too). A new counter is a new name in the
 * list, never an ad-hoc global.
 */

/** every counter a gate reads — the one list (the bench, the smoke, the HUD, debug.perf all iterate it) */
export const COUNTERS = [
  /** zustand store notifications: the canvas store, the Inspector playhead, the Studio timeline */
  "storeUpdates",
  /** event hub deliveries */
  "hubEvents",
  /** canvas autosaves */
  "saves",
  /** graph-index builds (src/state/canvasIndex.ts: one per structure change; a drag frame or a selection click builds none) */
  "indexBuilds",
  /** background-patch queue flushes (wired when the patch queue lands) */
  "patchFlushes",
  /** canvas `rev` bumps — the autosave's signal */
  "contentRevs",
  /** blob-store reads of a poster / clip record */
  "posterReads",
  /** React Flow `dimensions` changes (a node re-measured) */
  "rfDimensionChanges",
  /** Terminal store notifications */
  "termNotifies",
  /** media jobs queued (src/media/mediaWiring.ts: the app media scheduler counts one per job it creates) */
  "mediaQueued",
] as const;
export type CounterName = (typeof COUNTERS)[number];
export type CounterValues = Record<CounterName, number>;

/** pure: a record with every declared counter at zero */
export function zeroCounters(): CounterValues {
  const o = {} as CounterValues;
  for (const k of COUNTERS) o[k] = 0;
  return o;
}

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
  /** counters per second (the three the HUD has always shown, then every declared counter) */
  storeUpdates: number;
  hubEvents: number;
  saves: number;
  counters: CounterValues;
  /** JS heap, MB (Chromium only; 0 elsewhere) */
  heapMb: number;
  /** DOM elements */
  domNodes: number;
  /** mounted <video> / <audio> elements (decoders) */
  mediaElements: number;
  /** 2026-09-20: how late the 100 ms heartbeat timer fired at worst in the last second — main-thread time taken by JS / layout / paint.
   *  Low with a low fps = the GPU / compositor is the bottleneck (images, filters); high = JavaScript is. */
  busyMs: number;
  /** 2026-09-20: the slowest named things of the last ten seconds (commands, canvas opens, LOD flips, long tasks) */
  slowest: SlowSpan[];
  /** the last second's frame durations, ms (the HUD's bar graph) */
  frames: number[];
  /** the moment of this snapshot */
  at: number;
}

/** something that took time, by name (`perf.span`) */
export interface Span {
  label: string;
  ms: number;
  at: number;
}
export interface SlowSpan {
  label: string;
  /** the worst of that name in the window */
  ms: number;
  /** how many of that name the window holds */
  count: number;
}

const SPAN_MIN_MS = 4;
const SPAN_KEEP = 400;
export const SLOW_WINDOW_MS = 10_000;

/** pure: the worst span per name inside the window, worst first, at most `n` */
export function foldSpans(spans: readonly Span[], now: number, windowMs = SLOW_WINDOW_MS, n = 6): SlowSpan[] {
  const byLabel = new Map<string, SlowSpan>();
  for (const s of spans) {
    if (s.at < now - windowMs) continue;
    const have = byLabel.get(s.label);
    if (!have) byLabel.set(s.label, { label: s.label, ms: s.ms, count: 1 });
    else {
      have.count += 1;
      if (s.ms > have.ms) have.ms = s.ms;
    }
  }
  return [...byLabel.values()].sort((a, b) => b.ms - a.ms).slice(0, n);
}

const EMPTY: PerfSnapshot = { fps: 0, avgMs: 0, maxMs: 0, slow: 0, longTasks: 0, longestTaskMs: 0, storeUpdates: 0, hubEvents: 0, saves: 0, counters: zeroCounters(), heapMb: 0, domNodes: 0, mediaElements: 0, busyMs: 0, slowest: [], frames: [], at: 0 };
const nowMs = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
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
  private counters: CounterValues = zeroCounters();
  /** running totals since the page loaded — never reset (the bench reads deltas of these) */
  private sums: CounterValues = zeroCounters();
  private longTasks: number[] = [];
  private lateness: number[] = [];
  private spans: Span[] = [];
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private observer: PerformanceObserver | null = null;
  private listeners = new Set<(s: PerfSnapshot) => void>();
  snapshot: PerfSnapshot = EMPTY;
  running = false;

  count(what: CounterName, n = 1): void {
    this.counters[what] += n;
    this.sums[what] += n;
  }

  /** every counter's running total since the page loaded (a copy) */
  totals(): CounterValues {
    return { ...this.sums };
  }

  /** feed one frame boundary (the rAF loop calls this; tests call it by hand) */
  frame(now: number): void {
    if (this.last >= 0) this.frames.push(now - this.last);
    this.last = now;
  }

  /** something took `ms` — a command, a canvas open, an LOD flip, a long task; the HUD lists the slowest names of the last ten seconds. Cheap: nothing under 4 ms is kept. */
  span(label: string, ms: number, at = nowMs()): void {
    if (!(ms >= SPAN_MIN_MS)) return;
    this.spans.push({ label, ms, at });
    if (this.spans.length > SPAN_KEEP) this.spans.splice(0, this.spans.length - SPAN_KEEP);
  }

  /** the slowest named things of the last ten seconds (worst per name, worst first) */
  slowest(now = nowMs(), n = 6): SlowSpan[] {
    return foldSpans(this.spans, now, SLOW_WINDOW_MS, n);
  }

  /** feed one heartbeat's lateness, ms (the timer calls this; tests call it by hand) */
  late(ms: number): void {
    this.lateness.push(Math.max(0, ms));
  }

  /** fold the last second into a snapshot (tests call it by hand) */
  tick(now: number, env?: { heapMb?: number; domNodes?: number; mediaElements?: number }): PerfSnapshot {
    const stats = foldFrames(this.frames);
    const frames = this.frames;
    this.frames = [];
    const snap: PerfSnapshot = {
      ...stats,
      longTasks: this.longTasks.length,
      longestTaskMs: this.longTasks.reduce((m, d) => (d > m ? d : m), 0),
      storeUpdates: this.counters.storeUpdates,
      hubEvents: this.counters.hubEvents,
      saves: this.counters.saves,
      counters: { ...this.counters },
      heapMb: env?.heapMb ?? 0,
      domNodes: env?.domNodes ?? 0,
      mediaElements: env?.mediaElements ?? 0,
      busyMs: this.lateness.reduce((m, d) => (d > m ? d : m), 0),
      slowest: foldSpans(this.spans, now),
      frames,
      at: now,
    };
    this.spans = this.spans.filter((s) => s.at >= now - SLOW_WINDOW_MS);
    this.longTasks = [];
    this.lateness = [];
    this.counters = zeroCounters();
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
          for (const e of list.getEntries()) {
            this.longTasks.push(e.duration);
            this.span("long task", e.duration, e.startTime);
          }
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

/** which bundle this is — the HUD's DEV / PROD badge (judge smoothness on PROD: React's dev build is much slower) */
export const BUILD: "dev" | "prod" = import.meta.env?.DEV ? "dev" : "prod";

/** what the bench and the smoke read (`window.__bcvPerf`): numbers only, nothing that changes the app */
export interface PerfGlobal {
  build: "dev" | "prod";
  counters: readonly CounterName[];
  totals: () => CounterValues;
  snapshot: () => PerfSnapshot;
}

/** install the read-only hook on `target` (the window); idempotent */
export function installPerfGlobal(target: Record<string, unknown>, sampler: PerfSampler = perf, build: "dev" | "prod" = BUILD): PerfGlobal {
  const have = target.__bcvPerf as PerfGlobal | undefined;
  if (have) return have;
  const g: PerfGlobal = Object.freeze({ build, counters: COUNTERS, totals: () => sampler.totals(), snapshot: () => sampler.snapshot });
  target.__bcvPerf = g;
  return g;
}

if (typeof window !== "undefined") installPerfGlobal(window as unknown as Record<string, unknown>);
