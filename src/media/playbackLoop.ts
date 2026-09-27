/**
 * The one loop over a playing media element (the media standard R4/R5).
 *
 * `attachPlaybackLoop` ticks ONLY between the element's `play` and its
 * `pause` / `ended` — paced by requestVideoFrameCallback when the element
 * has it (the video's own frame rate), else requestAnimationFrame. Per tick:
 * the trim wrap (loop → back to the window's start, else pause) and ONE
 * `driver.publish(t)`. A paused element requests no frame at all, and a
 * driver that lost its clock (a newer surface took it) pauses the element.
 *
 * A window that runs to the media's own end cannot wrap on a tick (rVFC fires
 * per presented frame, and the last frame sits a frame BEFORE the end), so
 * the element's end is a wrap too: with `loop()` the `pause` the browser fires
 * as the media ends is swallowed (`el.ended`), and `ended` jumps back to the
 * window's start and plays on — the clock stays "playing" through the loop,
 * so a looping clip never commits anything once per loop.
 *
 * `pauseWhileHidden` pauses a playing element while the document is hidden
 * and resumes it when the document shows again (only if it paused it).
 *
 * Pure over `MediaLike` with injected `raf` / `caf`, so tests drive it with
 * fakes; MediaView and AudioView attach it to their real element.
 */
import type { ClockDriver } from "../kernel/media/playClock";

export interface MediaLike {
  readonly paused: boolean;
  /** true once playback reached the media's end (HTMLMediaElement.ended) */
  readonly ended?: boolean;
  currentTime: number;
  pause(): void;
  /** resume (HTMLMediaElement.play) — the end-of-media wrap needs it */
  play?(): unknown;
  addEventListener(t: "play" | "pause" | "ended" | "seeked", f: () => void): void;
  removeEventListener(t: "play" | "pause" | "ended" | "seeked", f: () => void): void;
  requestVideoFrameCallback?(cb: () => void): number;
  cancelVideoFrameCallback?(h: number): void;
}

export interface PlaybackLoopOptions {
  raf(cb: () => void): number;
  caf(h: number): void;
  /** the trim window in source seconds (read per tick — a live trim drag applies at once) */
  window(): { inSec: number; outSec: number };
  /** wrap to inSec at outSec (true) or pause there (false) */
  loop(): boolean;
  driver: ClockDriver | null;
  /** an extra per-tick consumer (imperative only) */
  onTick?(t: number): void;
}

/** the browser's frame scheduler for the rAF fallback (an element without rVFC — an <audio>); read lazily, so the module stays headless */
export const browserFrames: Pick<PlaybackLoopOptions, "raf" | "caf"> = {
  raf: (cb) => globalThis.requestAnimationFrame(() => cb()),
  caf: (h) => globalThis.cancelAnimationFrame(h),
};

/** the tiny slack before outSec that counts as "reached the end" (a frame's timestamp rarely lands exactly on it) */
const END_EPSILON = 1e-3;

export function attachPlaybackLoop(el: MediaLike, o: PlaybackLoopOptions): () => void {
  let pending: { h: number; via: "rvfc" | "raf" } | null = null;
  let disposed = false;
  /** the next `seeked` is our own trim wrap: publish it, never announce it as a seek */
  let wrapping = false;

  const cancel = () => {
    if (!pending) return;
    if (pending.via === "rvfc") el.cancelVideoFrameCallback?.(pending.h);
    else o.caf(pending.h);
    pending = null;
  };
  const schedule = () => {
    if (pending || disposed || el.paused) return;
    if (typeof el.requestVideoFrameCallback === "function") pending = { h: el.requestVideoFrameCallback(tick), via: "rvfc" };
    else pending = { h: o.raf(tick), via: "raf" };
  };
  const publish = (t: number) => {
    o.driver?.publish(t);
    o.onTick?.(t);
  };
  function tick(): void {
    pending = null;
    if (disposed || el.paused) return;
    if (o.driver && !o.driver.active) {
      el.pause(); // a newer surface drives the clock now
      return;
    }
    let t = el.currentTime;
    const w = o.window();
    if (w.outSec > w.inSec && t >= w.outSec - END_EPSILON) {
      if (o.loop()) {
        wrapping = true;
        el.currentTime = w.inSec;
        t = w.inSec;
      } else {
        el.pause();
        publish(Math.min(t, w.outSec));
        return;
      }
    }
    publish(t);
    schedule();
  }

  const onPlay = () => {
    if (o.driver && !o.driver.active) return;
    o.driver?.play();
    schedule();
  };
  /** the media's end inside a looping window: back to the start, playing on (true = wrapped) */
  const wrapAtEnd = (): boolean => {
    if (!o.loop() || typeof el.play !== "function" || (o.driver && !o.driver.active)) return false;
    const w = o.window();
    wrapping = true;
    el.currentTime = w.inSec;
    const refused = () => o.driver?.pause(); // the element stays paused: the clock must say so (the swallowed 'pause' never reached it)
    try {
      void Promise.resolve(el.play()).catch(refused);
    } catch {
      refused();
    }
    publish(w.inSec);
    return true;
  };
  const onPause = () => {
    cancel();
    if (el.ended && o.loop() && typeof el.play === "function") return; // the end of the media: 'ended' wraps it, the clock keeps playing
    o.driver?.pause();
  };
  const onEnded = () => {
    cancel();
    if (wrapAtEnd()) return;
    o.driver?.ended();
  };
  const onSeeked = () => {
    const t = el.currentTime;
    if (wrapping) {
      wrapping = false;
      publish(t);
      return;
    }
    o.driver?.seeked(t);
    o.onTick?.(t);
  };

  el.addEventListener("play", onPlay);
  el.addEventListener("pause", onPause);
  el.addEventListener("ended", onEnded);
  el.addEventListener("seeked", onSeeked);
  if (!el.paused) onPlay();

  return () => {
    disposed = true;
    cancel();
    el.removeEventListener("play", onPlay);
    el.removeEventListener("pause", onPause);
    el.removeEventListener("ended", onEnded);
    el.removeEventListener("seeked", onSeeked);
  };
}

/** what pauseWhileHidden needs of the document (the real one in the app, a fake in tests) */
export interface DocLike {
  readonly hidden: boolean;
  addEventListener(t: "visibilitychange", f: () => void): void;
  removeEventListener(t: "visibilitychange", f: () => void): void;
}

/**
 * Pause a playing element while the document is hidden (a minimised window, another
 * browser tab) and resume it when the document shows again — only when it was this
 * helper that paused it (a user's own pause stays). Returns the disposer.
 */
export function pauseWhileHidden(el: MediaLike, doc: DocLike): () => void {
  let pausedByUs = false;
  const onVisibility = () => {
    if (doc.hidden) {
      if (!el.paused) {
        pausedByUs = true;
        el.pause();
      }
    } else if (pausedByUs) {
      pausedByUs = false;
      if (el.paused && typeof el.play === "function") {
        try {
          void Promise.resolve(el.play()).catch(() => undefined);
        } catch {
          /* the element stays paused; a click resumes it */
        }
      }
    }
  };
  doc.addEventListener("visibilitychange", onVisibility);
  return () => doc.removeEventListener("visibilitychange", onVisibility);
}
