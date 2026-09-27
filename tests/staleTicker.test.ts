/**
 * The node status standard, S4 — the stale ticker is armed ONLY while runs
 * exist: an empty registry holds no timer (idle means idle); the interval
 * starts on run.created, calls refreshStale every 15 s, and stops when the
 * last active run finishes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry, STALE_AFTER_MS } from "../src/kernel/runs/runRegistry";
import { createStaleTicker, STALE_TICK_MS } from "../src/canvas/status/staleTicker";

const flush = () => new Promise<void>((r) => queueMicrotask(r)); // hub listeners run in a microtask

describe("the stale ticker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("holds no timer with an empty registry, starts on run.created, stops when the last run finishes", async () => {
    const hub = createEventHub();
    const reg = createRunRegistry({ hub, now: () => 1_000 });
    const refresh = vi.spyOn(reg, "refreshStale");
    const ticker = createStaleTicker({ registry: reg, hub });
    expect(ticker.armed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0); // idle means idle
    vi.advanceTimersByTime(STALE_TICK_MS * 4);
    expect(refresh).not.toHaveBeenCalled();

    const a = reg.createRun({ kind: "t", label: "a" });
    const b = reg.createRun({ kind: "t", label: "b" });
    await flush();
    expect(ticker.armed()).toBe(true);
    expect(vi.getTimerCount()).toBe(1); // one interval, however many runs
    vi.advanceTimersByTime(STALE_TICK_MS);
    expect(refresh).toHaveBeenCalledTimes(1);

    reg.transition(a.runId, "running");
    reg.transition(a.runId, "done");
    await flush();
    expect(ticker.armed()).toBe(true); // b is still active
    reg.transition(b.runId, "cancelled");
    await flush();
    expect(ticker.armed()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    ticker.dispose();
  });

  it("each tick lets the registry flip a silent running run to stalled, notifying only that node", async () => {
    let t = 0;
    const hub = createEventHub();
    const reg = createRunRegistry({ hub, now: () => t });
    const ticker = createStaleTicker({ registry: reg, hub });
    const r = reg.createRun({ kind: "t", label: "slow", nodeId: "n1", canvasId: "cv" });
    reg.transition(r.runId, "running");
    await flush();
    const heard: string[] = [];
    const off = reg.subscribeNode("n1", () => heard.push("n1"));
    t = STALE_AFTER_MS + 1;
    vi.advanceTimersByTime(STALE_TICK_MS);
    expect(reg.activeForNode("n1")?.stalled).toBe(true);
    expect(heard).toEqual(["n1"]);
    vi.advanceTimersByTime(STALE_TICK_MS); // still stalled: no flip, no notify
    expect(heard).toEqual(["n1"]);
    off();
    ticker.dispose();
    expect(vi.getTimerCount()).toBe(0); // dispose clears the interval
  });

  it("a ticker armed while runs already exist starts at once", () => {
    const hub = createEventHub();
    const reg = createRunRegistry({ hub });
    reg.createRun({ kind: "t", label: "early" });
    const ticker = createStaleTicker({ registry: reg, hub });
    expect(ticker.armed()).toBe(true);
    ticker.dispose();
    expect(ticker.armed()).toBe(false);
  });
});
