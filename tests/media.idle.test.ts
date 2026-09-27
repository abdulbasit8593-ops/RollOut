/**
 * Idle means idle (the media standard R5 — the gate of rebuild step M8):
 * with the media scheduler, the three clocks, a PAUSED media element in the
 * one playback loop and a non-playing draw loop all armed, ten seconds of
 * fake time request ZERO animation frames and run ZERO scheduler flushes.
 * The Inspector set to "still" with nothing selected is the same: nothing
 * autoplays, so nothing ticks. A playing element ticks at its frame rate
 * only while it plays, and a hidden document pauses it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaScheduler } from "../src/kernel/media/scheduler";
import { clocks } from "../src/kernel/media/playClock";
import { attachPlaybackLoop, browserFrames, pauseWhileHidden, type DocLike, type MediaLike } from "../src/media/playbackLoop";
import { createDrawLoop } from "../src/plugins/studio/timeline/drawLoop";
import { inspectorAutoPlay } from "../src/media/inspectorPlayback";

type Ev = "play" | "pause" | "ended" | "seeked";
class FakeVideo implements MediaLike {
  paused = true;
  currentTime = 0;
  private ls: Record<string, Set<() => void>> = {};
  constructor(autoPlay: boolean | undefined) {
    if (autoPlay ?? true) queueMicrotask(() => void this.play()); // a <video> autoplays unless told not to
  }
  addEventListener(t: Ev, f: () => void) {
    (this.ls[t] ??= new Set()).add(f);
  }
  removeEventListener(t: Ev, f: () => void) {
    this.ls[t]?.delete(f);
  }
  play() {
    if (!this.paused) return;
    this.paused = false;
    for (const f of [...(this.ls.play ?? [])]) f();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    for (const f of [...(this.ls.pause ?? [])]) f();
  }
}

let rafQueue: (() => void)[] = [];
let rafRequested = 0;

beforeEach(() => {
  rafQueue = [];
  rafRequested = 0;
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
    rafRequested++;
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** ten seconds at 60 Hz: run whatever frames were asked for, advance the timers */
function tenSeconds(): number {
  let ran = 0;
  for (let i = 0; i < 600; i++) {
    const q = rafQueue;
    rafQueue = [];
    for (const cb of q) {
      ran++;
      cb();
    }
    vi.advanceTimersByTime(1000 / 60);
  }
  return ran;
}

function armEverything(video: MediaLike) {
  let idleRequested = 0;
  const scheduler = createMediaScheduler({
    raf: (cb) => void browserFrames.raf(cb),
    idle: (cb) => {
      idleRequested++;
      setTimeout(cb, 50);
    },
    isBusy: () => clocks.transport.get().playing,
  });
  const offs = [clocks.inspector.subscribe(() => {}), clocks.transport.subscribe(() => {}), clocks.hover.subscribe(() => {})];
  const driver = clocks.inspector.drive("mediaview:canvas.inspector", "n1");
  const detach = attachPlaybackLoop(video, { ...browserFrames, window: () => ({ inSec: 0, outSec: 10 }), loop: () => true, driver });
  let drawn = 0;
  const draw = createDrawLoop({ raf: (cb) => browserFrames.raf(() => cb(0)), caf: browserFrames.caf, frame: () => (drawn++, clocks.transport.get().playing ? "again" : "done") });
  return {
    scheduler,
    driver,
    idleRequested: () => idleRequested,
    drawn: () => drawn,
    dispose() {
      draw.dispose();
      detach();
      driver.release();
      for (const off of offs) off();
    },
  };
}

describe("idle means idle", () => {
  it("a paused element, a sleeping draw loop, three clocks and an empty scheduler: 10 s → zero frames, zero flushes", async () => {
    const video = new FakeVideo(false);
    const armed = armEverything(video);
    await Promise.resolve();
    expect(tenSeconds()).toBe(0);
    expect(rafRequested).toBe(0);
    expect(armed.scheduler.stats().flushes).toBe(0);
    expect(armed.idleRequested()).toBe(0); // declaring nothing starts nothing
    expect(armed.drawn()).toBe(0);
    armed.dispose();
  });

  it("the Inspector set to still, nothing selected: nothing autoplays, so the Inspector loop requests nothing", async () => {
    const video = new FakeVideo(inspectorAutoPlay("still"));
    const armed = armEverything(video);
    await Promise.resolve();
    expect(video.paused).toBe(true);
    expect(tenSeconds()).toBe(0);
    expect(clocks.inspector.get().playing).toBe(false);
    armed.dispose();
  });

  it("the default (play): the selected video ticks only while it plays — pausing it, or hiding the document, stops every frame", async () => {
    const video = new FakeVideo(inspectorAutoPlay("play"));
    const armed = armEverything(video);
    const listeners = new Set<() => void>();
    const doc: DocLike & { hidden: boolean } = { hidden: false, addEventListener: (_t, f) => void listeners.add(f), removeEventListener: (_t, f) => void listeners.delete(f) };
    const offHidden = pauseWhileHidden(video, doc);
    await Promise.resolve();
    expect(video.paused).toBe(false);
    const playing = tenSeconds();
    expect(playing).toBeGreaterThanOrEqual(590); // one tick per frame (this element has no rVFC: the rAF fallback)
    doc.hidden = true;
    for (const f of listeners) f();
    expect(video.paused).toBe(true);
    rafRequested = 0;
    expect(tenSeconds()).toBeLessThanOrEqual(1); // at most the one frame already queued, which re-arms nothing
    expect(rafRequested).toBe(0);
    expect(armed.scheduler.stats().flushes).toBe(0);
    offHidden();
    armed.dispose();
  });
});
