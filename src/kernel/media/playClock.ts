/**
 * The playback clock (the media standard R4): a playhead is a plain signal,
 * never React state and never a store field written per frame.
 *
 * - ONE driver per clock: `drive(driverId, sourceId)` hands out a driver and
 *   takes the clock from the previous one (newest wins; the old driver reads
 *   `active === false` and pauses its media — `attachPlaybackLoop` does that
 *   on its next tick). Every driver method is a no-op once it lost the clock.
 * - Consumers draw imperatively: `subscribe` sees every publish (a field
 *   write + the listeners — at the video's frame rate while it plays);
 *   `subscribeEvery(step)` fires only when floor(t / step), `playing` or
 *   `sourceId` changes (the most a React component may take).
 * - Surfaces sync through discrete events (`on`): play, pause, ended, rate,
 *   seek (the driver moved the playhead) and seekRequest (someone asks the
 *   driver to move it — `requestSeek` never moves `t` by itself).
 *
 * Pure: no DOM, no React, no zustand. `ClockFrame` is ONE mutable object per
 * clock — listeners read it, never keep it.
 */

export type ClockName = "inspector" | "transport" | "hover";

export interface ClockFrame {
  t: number;
  playing: boolean;
  rate: number;
  sourceId: string | null;
  /** bumps on every change (publish, play, pause, seek, rate, driver change) */
  seq: number;
}

export type ClockEvent =
  | { type: "play" | "pause" | "ended" | "rate"; t: number; sourceId: string }
  /** the driver moved the playhead */
  | { type: "seek"; t: number; sourceId: string; by: string }
  /** someone asks the driver to move it */
  | { type: "seekRequest"; t: number; by: string };

export interface ClockDriver {
  /** false once a newer driver took the clock (or after release) */
  readonly active: boolean;
  /** per frame: a field write + the subscribe() listeners; no-op when !active */
  publish(t: number): void;
  play(): void;
  pause(): void;
  ended(): void;
  seeked(t: number, by?: string): void;
  setRate(r: number): void;
  /** gives the clock up: sourceId null, not playing */
  release(): void;
}

/** what a reader gets — a clock, or a mapped view of one */
export interface ReadClock {
  get(): Readonly<ClockFrame>;
  /** every publish — imperative consumers only */
  subscribe(cb: (f: Readonly<ClockFrame>) => void): () => void;
  /** only when floor(t / step), playing or sourceId change */
  subscribeEvery(stepSec: number, cb: (f: Readonly<ClockFrame>) => void): () => void;
  /** discrete events: all cross-surface sync */
  on(cb: (e: ClockEvent) => void): () => void;
}

export interface PlayClock extends ReadClock {
  readonly name: ClockName;
  /** newest driver wins; the old one sees active=false and pauses its media */
  drive(driverId: string, sourceId: string): ClockDriver;
  /** emits seekRequest; only the active driver acts on it */
  requestSeek(t: number, by: string): void;
}

/** a listener's error never breaks the driver's frame; it still surfaces (window error → the Terminal) */
function safely<A>(cb: (a: A) => void, a: A): void {
  try {
    cb(a);
  } catch (e) {
    queueMicrotask(() => {
      throw e;
    });
  }
}

/** the bucket a frame falls in for subscribeEvery (pure; shared with useClockEvery) */
export function clockBucket(t: number, stepSec: number): number {
  return stepSec > 0 ? Math.floor(t / stepSec) : t;
}

function everyFilter(stepSec: number, first: Readonly<ClockFrame>, cb: (f: Readonly<ClockFrame>) => void): (f: Readonly<ClockFrame>) => void {
  let bucket = clockBucket(first.t, stepSec);
  let playing = first.playing;
  let sourceId = first.sourceId;
  return (f) => {
    const b = clockBucket(f.t, stepSec);
    if (b === bucket && f.playing === playing && f.sourceId === sourceId) return;
    bucket = b;
    playing = f.playing;
    sourceId = f.sourceId;
    cb(f);
  };
}

export function createPlayClock(name: ClockName): PlayClock {
  const frame: ClockFrame = { t: 0, playing: false, rate: 1, sourceId: null, seq: 0 };
  const subs = new Set<(f: Readonly<ClockFrame>) => void>();
  const events = new Set<(e: ClockEvent) => void>();
  let current: object | null = null;

  function notify(): void {
    frame.seq++;
    for (const cb of subs) safely(cb, frame);
  }
  function emit(e: ClockEvent): void {
    for (const cb of events) safely(cb, e);
  }
  function stopPlaying(type: "pause" | "ended"): void {
    if (!frame.playing) return;
    frame.playing = false;
    if (frame.sourceId !== null) emit({ type, t: frame.t, sourceId: frame.sourceId });
  }

  const clock: PlayClock = {
    name,
    get: () => frame,
    subscribe(cb) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    subscribeEvery(stepSec, cb) {
      const f = everyFilter(stepSec, frame, cb);
      subs.add(f);
      return () => void subs.delete(f);
    },
    on(cb) {
      events.add(cb);
      return () => void events.delete(cb);
    },
    requestSeek(t, by) {
      emit({ type: "seekRequest", t, by });
    },
    drive(driverId, sourceId) {
      const token = {};
      // the previous driver loses the clock: its media stops (the "pause" tells every listener)
      stopPlaying("pause");
      current = token;
      if (frame.sourceId !== sourceId) frame.t = 0;
      frame.sourceId = sourceId;
      frame.rate = 1;
      notify();
      const mine = () => current === token;
      const driver: ClockDriver = {
        get active() {
          return mine();
        },
        publish(t) {
          if (!mine()) return;
          frame.t = t;
          notify();
        },
        play() {
          if (!mine() || frame.playing) return;
          frame.playing = true;
          emit({ type: "play", t: frame.t, sourceId });
          notify();
        },
        pause() {
          if (!mine() || !frame.playing) return;
          stopPlaying("pause");
          notify();
        },
        ended() {
          if (!mine()) return;
          const was = frame.playing;
          frame.playing = false;
          emit({ type: "ended", t: frame.t, sourceId });
          if (was) notify();
        },
        seeked(t, by = driverId) {
          if (!mine()) return;
          frame.t = t;
          emit({ type: "seek", t, sourceId, by });
          notify();
        },
        setRate(r) {
          if (!mine() || frame.rate === r) return;
          frame.rate = r;
          emit({ type: "rate", t: frame.t, sourceId });
          notify();
        },
        release() {
          if (!mine()) return;
          stopPlaying("pause");
          current = null;
          frame.sourceId = null;
          notify();
        },
      };
      return driver;
    },
  };
  return clock;
}

/** the app's three clocks: the Inspector's source seconds, the Studio transport's timeline seconds, the hovered card's source seconds */
export const clocks: { readonly inspector: PlayClock; readonly transport: PlayClock; readonly hover: PlayClock } = {
  inspector: createPlayClock("inspector"),
  transport: createPlayClock("transport"),
  hover: createPlayClock("hover"),
};

/** a read-only view through a mapping (the strip draws the Inspector's time in timeline seconds); events carry mapped times */
export function mapClock(c: ReadClock, f: (t: number) => number): ReadClock {
  const mapped: ClockFrame = { t: 0, playing: false, rate: 1, sourceId: null, seq: -1 };
  const read = (): Readonly<ClockFrame> => {
    const src = c.get();
    if (mapped.seq !== src.seq) {
      mapped.t = f(src.t);
      mapped.playing = src.playing;
      mapped.rate = src.rate;
      mapped.sourceId = src.sourceId;
      mapped.seq = src.seq;
    }
    return mapped;
  };
  return {
    get: read,
    subscribe: (cb) => c.subscribe(() => cb(read())),
    subscribeEvery(stepSec, cb) {
      const filter = everyFilter(stepSec, read(), cb);
      return c.subscribe(() => filter(read()));
    },
    on: (cb) => c.on((e) => cb({ ...e, t: f(e.t) })),
  };
}
