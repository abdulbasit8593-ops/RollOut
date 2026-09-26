/**
 * The playback clock (the media standard R4, step L2): the newest driver
 * wins, an old driver's calls are no-ops, subscribeEvery fires only on a
 * bucket / playing / sourceId change, requestSeek never moves the playhead
 * by itself, and mapClock maps both frames and events.
 */
import { describe, expect, it } from "vitest";
import { clocks, createPlayClock, mapClock, type ClockEvent } from "../src/kernel/media/playClock";

describe("drivers", () => {
  it("drive() — newest wins; the old driver's publish is a no-op and it reads active=false", () => {
    const c = createPlayClock("inspector");
    const a = c.drive("mediaview:canvas.inspector", "node-1");
    a.publish(1.5);
    expect(c.get()).toMatchObject({ t: 1.5, sourceId: "node-1" });
    const b = c.drive("mediaview:library.pane", "node-1");
    expect(a.active).toBe(false);
    expect(b.active).toBe(true);
    a.publish(9);
    a.play();
    a.seeked(7);
    expect(c.get()).toMatchObject({ t: 1.5, playing: false }); // same source: t is kept
    b.publish(2);
    expect(c.get().t).toBe(2);
  });

  it("a new source starts at 0; the previous driver's playback ends with a pause event", () => {
    const c = createPlayClock("hover");
    const events: ClockEvent[] = [];
    c.on((e) => events.push(e));
    const a = c.drive("card", "n1");
    a.play();
    a.publish(3);
    c.drive("card", "n2");
    expect(c.get()).toMatchObject({ t: 0, playing: false, sourceId: "n2" });
    expect(events).toEqual([
      { type: "play", t: 0, sourceId: "n1" },
      { type: "pause", t: 3, sourceId: "n1" },
    ]);
  });

  it("release() gives the clock up: sourceId null, not playing, and the driver goes inactive", () => {
    const c = createPlayClock("inspector");
    const d = c.drive("x", "n1");
    d.play();
    d.release();
    expect(d.active).toBe(false);
    expect(c.get()).toMatchObject({ playing: false, sourceId: null });
    // releasing an old driver never touches the new one
    const e = c.drive("y", "n2");
    d.release();
    expect(e.active).toBe(true);
    expect(c.get().sourceId).toBe("n2");
  });
});

describe("subscribers", () => {
  it("subscribe sees every publish (one mutable frame; seq bumps)", () => {
    const c = createPlayClock("transport");
    const d = c.drive("preview:a", "doc-1");
    const seen: number[] = [];
    const seqs: number[] = [];
    const off = c.subscribe((f) => {
      seen.push(f.t);
      seqs.push(f.seq);
      expect(f).toBe(c.get());
    });
    for (let i = 1; i <= 5; i++) d.publish(i / 10);
    off();
    d.publish(1);
    expect(seen).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
    expect(new Set(seqs).size).toBe(5);
  });

  it("subscribeEvery(0.25) fires only on a bucket, playing or sourceId change (100 publishes in one bucket → 0 calls)", () => {
    const c = createPlayClock("transport");
    const d = c.drive("preview:a", "doc-1");
    d.publish(1.0);
    let calls = 0;
    c.subscribeEvery(0.25, () => calls++);
    for (let i = 0; i < 100; i++) d.publish(1.0 + (i / 100) * 0.249);
    expect(calls).toBe(0);
    d.publish(1.26); // next bucket
    expect(calls).toBe(1);
    d.publish(1.3);
    expect(calls).toBe(1);
    d.play();
    expect(calls).toBe(2);
    d.pause();
    expect(calls).toBe(3);
    c.drive("preview:b", "doc-2"); // sourceId change (t → 0 as well)
    expect(calls).toBe(4);
  });

  it("requestSeek emits seekRequest and never moves t by itself; only the driver's seeked does", () => {
    const c = createPlayClock("inspector");
    const d = c.drive("mediaview", "n1");
    d.publish(4);
    const events: ClockEvent[] = [];
    c.on((e) => events.push(e));
    c.requestSeek(10, "strip");
    expect(c.get().t).toBe(4);
    expect(events).toEqual([{ type: "seekRequest", t: 10, by: "strip" }]);
    // the active driver acts on it
    d.seeked(10, "strip");
    expect(c.get().t).toBe(10);
    expect(events[1]).toEqual({ type: "seek", t: 10, sourceId: "n1", by: "strip" });
  });

  it("play / pause / ended / rate / seek events carry the sourceId; repeats are silent", () => {
    const c = createPlayClock("inspector");
    const d = c.drive("mv", "n7");
    const events: ClockEvent[] = [];
    c.on((e) => events.push(e));
    d.play();
    d.play();
    d.setRate(2);
    d.setRate(2);
    d.publish(3);
    d.pause();
    d.pause();
    d.seeked(1);
    d.ended();
    expect(events).toEqual([
      { type: "play", t: 0, sourceId: "n7" },
      { type: "rate", t: 0, sourceId: "n7" },
      { type: "pause", t: 3, sourceId: "n7" },
      { type: "seek", t: 1, sourceId: "n7", by: "mv" },
      { type: "ended", t: 1, sourceId: "n7" },
    ]);
    expect(c.get().rate).toBe(2);
  });

  it("a throwing listener never breaks the driver's frame", async () => {
    const c = createPlayClock("hover");
    const d = c.drive("card", "n1");
    const errors: unknown[] = [];
    const orig = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (cb) =>
      orig(() => {
        try {
          cb();
        } catch (e) {
          errors.push(e);
        }
      });
    const seen: number[] = [];
    try {
      c.subscribe(() => {
        throw new Error("boom");
      });
      c.subscribe((f) => seen.push(f.t));
      d.publish(2);
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      globalThis.queueMicrotask = orig;
    }
    expect(seen).toEqual([2]);
    expect(errors).toHaveLength(1);
  });
});

describe("mapClock", () => {
  it("maps t in frames, subscriptions and events, and forwards playing / sourceId", () => {
    const c = createPlayClock("inspector");
    const toTimeline = (t: number) => t - 2 + 10; // a clip trimmed at 2 s placed at 10 s
    const m = mapClock(c, toTimeline);
    const d = c.drive("mv", "n1");
    d.publish(3);
    expect(m.get()).toMatchObject({ t: 11, sourceId: "n1", playing: false });
    const seen: number[] = [];
    m.subscribe((f) => seen.push(f.t));
    const events: ClockEvent[] = [];
    m.on((e) => events.push(e));
    d.play();
    d.publish(4);
    d.seeked(2.5);
    expect(seen).toEqual([11, 12, 10.5]);
    expect(events).toEqual([
      { type: "play", t: 11, sourceId: "n1" },
      { type: "seek", t: 10.5, sourceId: "n1", by: "mv" },
    ]);
  });

  it("subscribeEvery on a mapped clock buckets the MAPPED time", () => {
    const c = createPlayClock("inspector");
    const m = mapClock(c, (t) => t * 2);
    const d = c.drive("mv", "n1");
    let calls = 0;
    m.subscribeEvery(1, () => calls++);
    d.publish(0.2); // mapped 0.4
    d.publish(0.45); // mapped 0.9
    expect(calls).toBe(0);
    d.publish(0.5); // mapped 1.0 — next bucket
    expect(calls).toBe(1);
  });
});

describe("the app's clocks and purity", () => {
  it("there are exactly three named clocks", () => {
    expect(Object.keys(clocks).sort()).toEqual(["hover", "inspector", "transport"]);
    expect(clocks.inspector.name).toBe("inspector");
    expect(clocks.transport.name).toBe("transport");
    expect(clocks.hover.name).toBe("hover");
  });

  it("the clock module imports neither react nor zustand and touches no browser global", () => {
    const src = (import.meta.glob("/src/kernel/media/playClock.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)["/src/kernel/media/playClock.ts"];
    expect(src).toBeTruthy();
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bimport\b/);
    expect(code).not.toMatch(/\b(react|zustand|window|document|requestAnimationFrame|performance)\b/);
  });
});
