/**
 * React's two doors to a playback clock (the media standard R4):
 *
 * - `useClockEvery(clock, step)` — the MOST a component may take: a sample
 *   that changes only when floor(t / step), `playing` or `sourceId` changes
 *   (0.25 s for a readout). Never per frame.
 * - `useClockDom(clock, ref, write)` — per-frame visuals: `write` draws into
 *   the element (a style, a text node, a canvas) on every publish, with no
 *   React render at all.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { clockBucket, type ClockFrame, type ReadClock } from "../kernel/media/playClock";

export interface ClockSample {
  /** t floored to the step */
  readonly t: number;
  readonly playing: boolean;
  readonly sourceId: string | null;
}

/** the sample a frame gives at `stepSec` (pure) */
export function clockSample(f: Readonly<ClockFrame>, stepSec: number): ClockSample {
  const b = clockBucket(f.t, stepSec);
  return { t: stepSec > 0 ? b * stepSec : f.t, playing: f.playing, sourceId: f.sourceId };
}

/** the cached sample still describes the frame (pure) — the snapshot keeps its identity until this turns false */
export function sampleHolds(s: ClockSample, f: Readonly<ClockFrame>, stepSec: number): boolean {
  // s.t is bucket * step; floor(s.t / step) can land one bucket low in floating point (0.1 * 43 / 0.1 = 42.99…),
  // which would hand useSyncExternalStore a fresh snapshot on every read (a render loop) — round recovers the bucket exactly
  const sampled = stepSec > 0 ? Math.round(s.t / stepSec) : s.t;
  return s.playing === f.playing && s.sourceId === f.sourceId && sampled === clockBucket(f.t, stepSec);
}

export function useClockEvery(clock: ReadClock, stepSec: number): ClockSample {
  const cache = useRef<{ clock: ReadClock; step: number; sample: ClockSample } | null>(null);
  const getSnapshot = useCallback((): ClockSample => {
    const f = clock.get();
    const c = cache.current;
    if (c && c.clock === clock && c.step === stepSec && sampleHolds(c.sample, f, stepSec)) return c.sample;
    const sample = clockSample(f, stepSec);
    cache.current = { clock, step: stepSec, sample };
    return sample;
  }, [clock, stepSec]);
  const subscribe = useCallback((notify: () => void) => clock.subscribeEvery(stepSec, notify), [clock, stepSec]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * `deps`: what else re-runs the first write and the subscription — pass what decides whether the element is
 * mounted (an element rendered conditionally mounts after the first effect ran) and what `write` reads that is
 * not in the frame (the element is redrawn at once when it changes, not only at the next publish).
 */
export function useClockDom<E extends Element>(clock: ReadClock, ref: RefObject<E | null>, write: (el: E, f: Readonly<ClockFrame>) => void, deps: readonly unknown[] = []): void {
  const writeRef = useRef(write);
  writeRef.current = write;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    writeRef.current(el, clock.get());
    return clock.subscribe((f) => writeRef.current(el, f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, ref, ...deps]);
}
