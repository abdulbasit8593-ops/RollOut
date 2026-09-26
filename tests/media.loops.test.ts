/**
 * The loops over media (the media standard R4/R5, step L2): a paused element
 * requests no frame, a playing one ticks once per frame with one publish, the
 * trim window wraps or pauses, a driver that lost its clock pauses its
 * media; the draw loop runs one frame per invalidation and continuously only
 * while its frame answers "again"; the React clock doors sample by bucket.
 */
import { describe, expect, it } from "vitest";
import { attachPlaybackLoop, type MediaLike } from "../src/media/playbackLoop";
import { createDrawLoop } from "../src/plugins/studio/timeline/drawLoop";
import { createPlayClock } from "../src/kernel/media/playClock";
import { clockSample, sampleHolds } from "../src/media/useClock";

type Ev = "play" | "pause" | "ended" | "seeked";

class FakeMedia implements MediaLike {
  paused = true;
  currentTime = 0;
  listeners: Record<string, Set<() => void>> = {};
  rvfc: Map<number, () => void> | null;
  private next = 1;
  constructor(withRvfc: boolean) {
    this.rvfc = withRvfc ? new Map() : null;
    if (withRvfc) {
      this.requestVideoFrameCallback = (cb: () => void) => {
        const h = this.next++;
        this.rvfc!.set(h, cb);
        return h;
      };
      this.cancelVideoFrameCallback = (h: number) => void this.rvfc!.delete(h);
    }
  }
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (h: number) => void;
  addEventListener(t: Ev, f: () => void) {
    (this.listeners[t] ??= new Set()).add(f);
  }
  removeEventListener(t: Ev, f: () => void) {
    this.listeners[t]?.delete(f);
  }
  fire(t: Ev) {
    for (const f of [...(this.listeners[t] ?? [])]) f();
  }
  play() {
    this.paused = false;
    this.fire("play");
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.fire("pause");
  }
  seek(t: number) {
    this.currentTime = t;
    this.fire("seeked");
  }
  /** run the pending video-frame callbacks */
  frame() {
    const cbs = [...this.rvfc!.values()];
    this.rvfc!.clear();
    for (const cb of cbs) cb();
    return cbs.length;
  }
}

function fakeRaf() {
  const pending = new Map<number, (now: number) => void>();
  let next = 1;
  let requested = 0;
  return {
    raf: (cb: (now: number) => void) => {
      requested++;
      const h = next++;
      pending.set(h, cb);
      return h;
    },
    caf: (h: number) => void pending.delete(h),
    run(now = 0) {
      const cbs = [...pending.values()];
      pending.clear();
      for (const cb of cbs) cb(now);
      return cbs.length;
    },
    pending: () => pending.size,
    requested: () => requested,
  };
}

describe("attachPlaybackLoop", () => {
  it("a paused element requests zero frames — for any length of time", () => {
    const el = new FakeMedia(true);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 10 }), loop: () => true, driver: clock.drive("mv", "n1") });
    for (let i = 0; i < 600; i++) {
      r.run();
      el.frame();
    }
    expect(r.requested()).toBe(0);
    expect(el.rvfc!.size).toBe(0);
  });

  it("ticks after 'play' through rVFC, one driver.publish per tick, and stops after 'pause'", () => {
    const el = new FakeMedia(true);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const d = clock.drive("mv", "n1");
    const published: number[] = [];
    clock.subscribe((f) => published.push(f.t));
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 10 }), loop: () => true, driver: d });
    el.play();
    expect(clock.get().playing).toBe(true);
    published.length = 0;
    for (const t of [0.04, 0.08, 0.12]) {
      el.currentTime = t;
      expect(el.frame()).toBe(1);
    }
    expect(published).toEqual([0.04, 0.08, 0.12]);
    el.pause();
    expect(el.rvfc!.size).toBe(0); // no pending frame after pause
    expect(el.frame()).toBe(0);
    expect(clock.get().playing).toBe(false);
    expect(r.requested()).toBe(0); // rVFC present: rAF never used
  });

  it("falls back to rAF for an element without rVFC (audio) and leaves nothing pending after 'ended'", () => {
    const el = new FakeMedia(false);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const events: string[] = [];
    clock.on((e) => events.push(e.type));
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 0 }), loop: () => false, driver: clock.drive("av", "a1") });
    el.play();
    expect(r.pending()).toBe(1);
    el.currentTime = 0.5;
    r.run();
    expect(clock.get().t).toBe(0.5);
    expect(r.pending()).toBe(1);
    el.paused = true;
    el.fire("pause");
    el.fire("ended");
    expect(r.pending()).toBe(0);
    expect(events).toEqual(["play", "pause", "ended"]);
  });

  it("trim wrap at outSec: loop → back to inSec (published, never announced as a seek)", () => {
    const el = new FakeMedia(true);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const events: string[] = [];
    clock.on((e) => events.push(e.type));
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 2, outSec: 5 }), loop: () => true, driver: clock.drive("mv", "n1") });
    el.play();
    el.currentTime = 5.01;
    el.frame();
    expect(el.currentTime).toBe(2);
    expect(clock.get().t).toBe(2);
    el.fire("seeked"); // the element reports our own wrap
    expect(events).toEqual(["play"]);
    expect(el.paused).toBe(false);
    expect(el.rvfc!.size).toBe(1); // still ticking
  });

  it("trim wrap at outSec: no loop → pause there", () => {
    const el = new FakeMedia(true);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 2, outSec: 5 }), loop: () => false, driver: clock.drive("mv", "n1") });
    el.play();
    el.currentTime = 5.2;
    el.frame();
    expect(el.paused).toBe(true);
    expect(clock.get()).toMatchObject({ t: 5, playing: false });
    expect(el.rvfc!.size).toBe(0);
  });

  it("a user seek is a seek event; a driver that lost the clock pauses its media on the next tick", () => {
    const el = new FakeMedia(true);
    const r = fakeRaf();
    const clock = createPlayClock("inspector");
    const events: string[] = [];
    clock.on((e) => events.push(e.type));
    attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 10 }), loop: () => true, driver: clock.drive("mv:a", "n1") });
    el.play();
    el.seek(3);
    expect(clock.get().t).toBe(3);
    clock.drive("mv:b", "n2"); // a newer surface
    el.currentTime = 3.1;
    el.frame();
    expect(el.paused).toBe(true);
    expect(clock.get()).toMatchObject({ sourceId: "n2", t: 0 });
    expect(events).toEqual(["play", "seek", "pause"]);
  });

  it("an element already playing at attach starts ticking; the disposer cancels the frame and detaches", () => {
    const el = new FakeMedia(true);
    el.paused = false;
    const r = fakeRaf();
    let ticks = 0;
    const dispose = attachPlaybackLoop(el, { raf: r.raf, caf: r.caf, window: () => ({ inSec: 0, outSec: 0 }), loop: () => true, driver: null, onTick: () => ticks++ });
    el.frame();
    expect(ticks).toBe(1);
    dispose();
    expect(el.rvfc!.size).toBe(0);
    el.fire("play");
    expect(el.rvfc!.size).toBe(0);
  });
});

describe("createDrawLoop", () => {
  it("invalidate() → exactly one frame when frame() answers 'done'", () => {
    const r = fakeRaf();
    let frames = 0;
    const loop = createDrawLoop({ raf: r.raf, caf: r.caf, frame: () => (frames++, "done") });
    expect(loop.running()).toBe(false);
    loop.invalidate();
    loop.invalidate();
    loop.invalidate();
    expect(r.pending()).toBe(1);
    r.run();
    expect(frames).toBe(1);
    expect(loop.running()).toBe(false);
    for (let i = 0; i < 100; i++) r.run();
    expect(frames).toBe(1);
    expect(r.requested()).toBe(1);
  });

  it("continuous while 'again', idle once it answers 'done'", () => {
    const r = fakeRaf();
    let playing = true;
    let frames = 0;
    const loop = createDrawLoop({ raf: r.raf, caf: r.caf, frame: () => (frames++, playing ? "again" : "done") });
    loop.invalidate();
    for (let i = 0; i < 10; i++) r.run(i * 16);
    expect(frames).toBe(10);
    playing = false;
    r.run();
    expect(frames).toBe(11);
    expect(loop.running()).toBe(false);
    expect(r.run()).toBe(0);
  });

  it("an invalidation during a frame earns exactly one more frame", () => {
    const r = fakeRaf();
    let frames = 0;
    const loop = createDrawLoop({
      raf: r.raf,
      caf: r.caf,
      frame: () => {
        frames++;
        if (frames === 1) loop.invalidate();
        return "done";
      },
    });
    loop.invalidate();
    r.run();
    r.run();
    r.run();
    expect(frames).toBe(2);
  });

  it("dispose() cancels the pending frame and ignores later invalidations", () => {
    const r = fakeRaf();
    let frames = 0;
    const loop = createDrawLoop({ raf: r.raf, caf: r.caf, frame: () => (frames++, "again") });
    loop.invalidate();
    loop.dispose();
    expect(r.pending()).toBe(0);
    loop.invalidate();
    r.run();
    expect(frames).toBe(0);
    expect(loop.running()).toBe(false);
  });
});

describe("the clock sample React may take (useClockEvery's snapshot)", () => {
  it("a sample holds inside its bucket and changes on a bucket, playing or source change", () => {
    const c = createPlayClock("transport");
    const d = c.drive("p", "doc");
    d.publish(1.1);
    const s = clockSample(c.get(), 0.25);
    expect(s).toEqual({ t: 1, playing: false, sourceId: "doc" });
    d.publish(1.24);
    expect(sampleHolds(s, c.get(), 0.25)).toBe(true);
    d.publish(1.25);
    expect(sampleHolds(s, c.get(), 0.25)).toBe(false);
    d.publish(1.1);
    d.play();
    expect(sampleHolds(s, c.get(), 0.25)).toBe(false);
  });

  it("a sample holds inside its own bucket for a step that is not a binary fraction (no fresh snapshot per read)", () => {
    const c = createPlayClock("transport");
    const d = c.drive("p", "doc");
    for (const step of [0.1, 1 / 30, 1 / 24, 0.07]) {
      for (let i = 0; i < 5000; i++) {
        d.publish((i + 0.5) * step);
        const s = clockSample(c.get(), step);
        expect(sampleHolds(s, c.get(), step)).toBe(true);
      }
    }
  });
});
