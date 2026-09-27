/**
 * The Preview's frame loop (the media standard S9): frames run CONTINUOUSLY
 * only while the Preview drives a playing transport; otherwise it draws ONE
 * frame per invalidation and sleeps — a paused Preview requests no frame.
 *
 * `armPreviewLoop` builds the loop on `createDrawLoop` and subscribes the
 * invalidation sources that live outside the DOM:
 * - the timeline store: a transport change (a committed seek, play / pause,
 *   rate, the preview-axis hover time) or another active document;
 * - the transport clock's discrete events (play, pause, ended, seek, rate) —
 *   a still Preview repaints when the driving one seeks or stops.
 * The Preview adds the DOM sources itself (an element's loadeddata / seeked,
 * a resolved URL, the backing-store resize, a grade-renderer lease change,
 * visibilitychange) and a document change.
 *
 * `draw(now, dt)` gets the wall-clock step since the previous frame of the
 * same run — 0 on the first frame after the loop slept, so a play that starts
 * after a long pause never jumps the playhead.
 *
 * No DOM here (raf / caf are injected): tested in Node.
 */
import { clocks } from "../../../kernel/media/playClock";
import { createDrawLoop, type DrawLoop } from "./drawLoop";
import { useTimeline } from "./store";

/** a frame's step is clamped: a stalled tab never throws the playhead a second ahead */
export const MAX_FRAME_DT_SEC = 0.25;

export interface PreviewLoopOptions {
  raf(cb: (now: number) => void): number;
  caf(h: number): void;
  /** this Preview holds the transport clock (its lease is active and its tab shows) */
  driving(): boolean;
  /** one frame: advance (while playing) and draw */
  draw(now: number, dtSec: number): void;
}

export interface PreviewLoop {
  invalidate(): void;
  running(): boolean;
  dispose(): void;
}

export function armPreviewLoop(o: PreviewLoopOptions): PreviewLoop {
  let last = 0;
  let continuing = false;
  const loop: DrawLoop = createDrawLoop({
    raf: o.raf,
    caf: o.caf,
    frame: (now) => {
      const dt = continuing ? Math.max(0, Math.min(MAX_FRAME_DT_SEC, (now - last) / 1000)) : 0;
      last = now;
      o.draw(now, dt);
      continuing = o.driving() && useTimeline.getState().transport.playing;
      return continuing ? "again" : "done";
    },
  });
  const offStore = useTimeline.subscribe((s, prev) => {
    if (s.transport !== prev.transport || s.activeId !== prev.activeId) loop.invalidate();
  });
  const offClock = clocks.transport.on(() => loop.invalidate()); // play / pause / ended / seek / rate / a seek request
  loop.invalidate();
  return {
    invalidate: () => loop.invalidate(),
    running: () => loop.running(),
    dispose() {
      offStore();
      offClock();
      loop.dispose();
    },
  };
}
