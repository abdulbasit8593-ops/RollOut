/**
 * The Terminal's log as a data service (the canvas rebuild, R6): two circular
 * lanes that keep the C17 eviction rule without scanning, O(1) counters that
 * always equal a recount, one cached entries array per version, and at most
 * ONE notification per frame however many lines a burst pushes.
 */
import { describe, expect, it, vi } from "vitest";
import { createTermLog, termLog, TERM_CAPACITY, type TermEntry, type TermLevel } from "../src/plugins/terminal/log";
import { formatEntry, MAX, term, unseenErrors, useTerminal, visibleEntries } from "../src/plugins/terminal/store";
import { eventHub } from "../src/kernel/events/hub";
import { perf } from "../src/debug/perf";

const LEVELS: TermLevel[] = ["debug", "info", "warn", "error"];

/** a deterministic PRNG (mulberry32) — the same 10,000 pushes every run */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function recount(list: readonly TermEntry[]) {
  const c = { total: list.length, debug: 0, info: 0, warn: 0, error: 0 };
  for (const e of list) c[e.level]++;
  return c;
}

/** a hand-driven frame: schedule() queues, frame() runs what was queued */
function fakeFrames() {
  const queued: (() => void)[] = [];
  return {
    schedule: (flush: () => void) => void queued.push(flush),
    frame() {
      const run = queued.splice(0);
      for (const f of run) f();
      return run.length;
    },
    get pending() {
      return queued.length;
    },
  };
}

describe("the ring (C17)", () => {
  it("holds 2500 lines; at the cap the OLDEST NON-ERROR goes, else the oldest error", () => {
    expect(TERM_CAPACITY).toBe(2500);
    expect(MAX).toBe(TERM_CAPACITY);
    const log = createTermLog({ schedule: null, time: () => "t" });
    log.push("info", "a", "first info");
    log.push("error", "a", "first error");
    for (let i = 0; i < TERM_CAPACITY - 2; i++) log.push("debug", "a", `d${i}`);
    expect(log.entries()).toHaveLength(TERM_CAPACITY);
    log.push("warn", "a", "one more");
    const e = log.entries();
    expect(e).toHaveLength(TERM_CAPACITY);
    expect(e[0].text).toBe("first error"); // the error survived; the oldest non-error ("first info") went
    expect(e.some((x) => x.text === "first info")).toBe(false);
    expect(e[1].text).toBe("d0");
    expect(e.at(-1)?.text).toBe("one more");
  });

  it("chatter never pushes an error out while any non-error is left; only errors left → the oldest error goes", () => {
    const log = createTermLog({ capacity: 5, schedule: null, time: () => "t" });
    log.push("error", "a", "e1");
    log.push("debug", "a", "d1");
    log.push("error", "a", "e2");
    log.push("debug", "a", "d2");
    log.push("error", "a", "e3");
    for (let i = 0; i < 10; i++) log.push("debug", "a", `x${i}`);
    expect(log.entries().map((x) => x.text)).toEqual(["e1", "e2", "e3", "x8", "x9"]); // ids interleave by push order
    const errs = createTermLog({ capacity: 3, schedule: null, time: () => "t" });
    for (const t of ["e1", "e2", "e3", "e4"]) errs.push("error", "a", t);
    expect(errs.entries().map((x) => x.text)).toEqual(["e2", "e3", "e4"]);
    errs.push("debug", "a", "d"); // a new non-error line with only errors in the ring: the oldest error goes
    expect(errs.entries().map((x) => x.text)).toEqual(["e3", "e4", "d"]);
  });
});

describe("counters", () => {
  it("counts() equal a brute-force recount after 10,000 random pushes and after clear(); errorSeq is monotonic across clear()", () => {
    const log = createTermLog({ capacity: 700, schedule: null, time: () => "t" });
    const r = rng(42);
    let errorsPushed = 0;
    let lastSeq = 0;
    for (let i = 0; i < 10_000; i++) {
      const level = LEVELS[Math.floor(r() * 4)];
      if (level === "error") errorsPushed++;
      const e = log.push(level, "t", `${i}`, undefined, r() < 0.2 ? { pluginId: `p${Math.floor(r() * 3)}` } : undefined);
      const c = log.counts();
      expect(c.errorSeq).toBeGreaterThanOrEqual(lastSeq);
      lastSeq = c.errorSeq;
      expect(c.last).toBe(e);
      if (i % 997 === 0 || i === 9_999) expect({ total: c.total, debug: c.debug, info: c.info, warn: c.warn, error: c.error }).toEqual(recount(log.entries()));
      if (i === 5_000) {
        log.clear();
        expect(log.counts()).toMatchObject({ total: 0, debug: 0, info: 0, warn: 0, error: 0, last: null });
        expect(log.counts().errorSeq).toBe(lastSeq); // clear never rewinds the badge's sequence
        expect(log.entries()).toEqual([]);
      }
    }
    expect(log.counts().errorSeq).toBe(errorsPushed);
    const ids = log.entries().map((e) => e.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b)); // oldest → newest
    expect(log.entries()).toHaveLength(700);
  });

  it("counts() and entries() keep their identity until the next push / clear (useSyncExternalStore snapshots)", () => {
    const log = createTermLog({ schedule: null, time: () => "t" });
    log.push("info", "a", "x");
    const e1 = log.entries();
    const c1 = log.counts();
    expect(log.entries()).toBe(e1);
    expect(log.counts()).toBe(c1);
    expect(log.version()).toBe(1);
    log.push("info", "a", "y");
    expect(log.entries()).not.toBe(e1);
    expect(log.counts()).not.toBe(c1);
    const e2 = log.entries();
    log.clear();
    expect(log.entries()).not.toBe(e2);
    expect(log.version()).toBe(3);
  });

  it("channels() keeps first-seen order with core first; the same array until a new channel appears; clear() resets it", () => {
    const log = createTermLog({ schedule: null, time: () => "t" });
    expect(log.channels()).toEqual(["core"]);
    log.push("info", "a", "1", undefined, { pluginId: "weather" });
    log.push("info", "a", "2");
    const ch = log.channels();
    log.push("info", "a", "3", undefined, { pluginId: "weather" });
    expect(log.channels()).toBe(ch);
    log.push("info", "a", "4", undefined, { pluginId: "library" });
    expect(log.channels()).toEqual(["core", "weather", "library"]);
    log.clear();
    expect(log.channels()).toEqual(["core"]);
  });
});

describe("notifications", () => {
  it("500 pushes in one tick make ONE notify (a fake frame); nothing is scheduled while nobody listens", () => {
    const frames = fakeFrames();
    const onNotify = vi.fn();
    const log = createTermLog({ schedule: frames.schedule, onNotify, time: () => "t" });
    log.push("info", "a", "unheard");
    expect(frames.pending).toBe(0); // no listener, no frame
    const cb = vi.fn();
    const off = log.subscribe(cb);
    for (let i = 0; i < 500; i++) log.push(i % 50 === 0 ? "error" : "debug", "a", `${i}`);
    expect(cb).not.toHaveBeenCalled();
    expect(frames.pending).toBe(1);
    expect(frames.frame()).toBe(1);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledTimes(1);
    expect(frames.frame()).toBe(0); // idle: nothing more
    log.push("info", "a", "next frame");
    frames.frame();
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    log.push("info", "a", "after unsubscribe");
    expect(frames.pending).toBe(0);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("without a frame scheduler (Node) a listener hears each change at once", () => {
    const log = createTermLog({ schedule: null, time: () => "t" });
    const cb = vi.fn();
    log.subscribe(cb);
    log.push("info", "a", "x");
    log.clear();
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("the singleton announces terminal.entry at push with ids only, and counts termNotifies per delivered notification", async () => {
    const got: unknown[] = [];
    const off = eventHub.on("terminal.entry", (e) => got.push(e.payload));
    const before = perf.totals().termNotifies;
    const unsub = termLog.subscribe(() => {});
    const e = termLog.push("warn", "x", "the text never rides the event");
    await Promise.resolve(); // the hub delivers on a microtask; push emitted before returning
    expect(got.at(-1)).toEqual({ id: e.id, level: "warn", tag: "x" });
    expect(perf.totals().termNotifies).toBe(before + 1); // Node: no rAF → a synchronous notify
    unsub();
    off();
  });
});

describe("the public API is unchanged", () => {
  it("term / withCtx / formatEntry / visibleEntries behave as before over termLog", () => {
    useTerminal.getState().clear();
    term.withCtx({ runId: "run_1", nodeId: "n1" }).error("flow", "HTTP 500", "body");
    term.info("gen", "plain");
    const [a, b] = termLog.entries();
    expect(a).toMatchObject({ level: "error", tag: "flow", topic: "api", text: "HTTP 500", detail: "body", ctx: { runId: "run_1", nodeId: "n1" } });
    expect(typeof a.ts).toBe("number");
    expect(a.time).toMatch(/^\d{1,2}:\d{2}:\d{2}\.\d{3}$/);
    expect(formatEntry(a)).toBe(`${a.time} [ERROR] [flow] HTTP 500 · run=run_1 node=n1\nbody`);
    expect(formatEntry(b)).toBe(`${b.time} [INFO] [gen] plain`);
    expect(visibleEntries({ entries: termLog.entries(), filter: "error", channel: "all" })).toEqual([a]);
    expect(visibleEntries({ entries: termLog.entries(), filter: "all", channel: "all", query: "RUN_1" })).toEqual([a]);
  });

  it("the badge: errors pushed since the drawer last opened or closed (errorSeq - ackErrorSeq); clear acknowledges", () => {
    const t = useTerminal.getState();
    t.setOpen(true);
    t.setOpen(false);
    expect(unseenErrors()).toBe(0);
    term.error("x", "one");
    term.error("x", "two");
    term.warn("x", "not an error");
    expect(unseenErrors()).toBe(2);
    useTerminal.getState().toggle(); // open
    expect(unseenErrors()).toBe(0);
    term.error("x", "seen while open");
    useTerminal.getState().toggle(); // close: what was on screen is acknowledged
    expect(unseenErrors()).toBe(0);
    term.error("x", "while closed");
    expect(unseenErrors()).toBe(1);
    useTerminal.getState().clear();
    expect(unseenErrors()).toBe(0);
    useTerminal.getState().setOpen(true);
  });
});
