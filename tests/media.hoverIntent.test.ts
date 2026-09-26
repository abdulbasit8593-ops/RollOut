/**
 * Hover intent (the media standard R2 / I9, step L2): a card is hovered only
 * after 150 ms of dwell that began with a REAL pointer move after the last
 * wheel, never while a gesture runs; a gesture ends the hovered card; one
 * intent is pending at a time. Fake timers and an injected clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHoverIntent, HOVER_INTENT_MS } from "../src/media/card/hoverIntent";

function harness() {
  let busy = false;
  let wheelAt = 0;
  const log: string[] = [];
  const hi = createHoverIntent({
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    isBusy: () => busy,
    lastWheelAt: () => wheelAt,
    now: () => Date.now(),
    onStart: (id) => log.push(`start:${id}`),
    onEnd: (id) => log.push(`end:${id}`),
  });
  return {
    hi,
    log,
    setBusy: (b: boolean) => void (busy = b),
    wheel: () => void (wheelAt = Date.now()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("hover intent", () => {
  it("the dwell is 150 ms", () => {
    expect(HOVER_INTENT_MS).toBe(150);
  });

  it("onStart only after 150 ms over the card", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(149);
    expect(h.log).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.log).toEqual(["start:a"]);
    expect(h.hi.state()).toEqual({ pending: null, armed: false, hovered: "a" });
  });

  it("moving inside the card does not restart the dwell", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(100);
    h.hi.move("a", 12, 11);
    vi.advanceTimersByTime(50);
    expect(h.log).toEqual(["start:a"]);
  });

  it("leaving before 150 ms → no start; leaving after → end", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(120);
    h.hi.leave("a");
    vi.advanceTimersByTime(500);
    expect(h.log).toEqual([]);
    h.hi.enter("a", 20, 20);
    vi.advanceTimersByTime(150);
    h.hi.leave("a");
    expect(h.log).toEqual(["start:a", "end:a"]);
  });

  it("isBusy during the dwell → no start (a later real move arms again)", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(100);
    h.setBusy(true);
    vi.advanceTimersByTime(100);
    expect(h.log).toEqual([]);
    h.setBusy(false);
    vi.advanceTimersByTime(500);
    expect(h.log).toEqual([]);
    h.hi.move("a", 11, 10);
    vi.advanceTimersByTime(150);
    expect(h.log).toEqual(["start:a"]);
  });

  it("a card entered while busy never arms", () => {
    const h = harness();
    h.setBusy(true);
    h.hi.enter("a", 10, 10);
    expect(h.hi.state().armed).toBe(false);
    vi.advanceTimersByTime(300);
    expect(h.log).toEqual([]);
  });

  it("no real pointermove after the last wheel → no start", () => {
    const h = harness();
    h.hi.move("bg", 50, 50); // the pointer rests at (50, 50)
    vi.advanceTimersByTime(20);
    h.wheel(); // a wheel pan slides card "a" under the still pointer
    vi.advanceTimersByTime(20);
    h.hi.enter("a", 50, 50);
    h.hi.move("a", 50, 50); // the browser's synthetic move after scrolling: same coordinates
    vi.advanceTimersByTime(1000);
    expect(h.log).toEqual([]);
    // the user really moves the mouse
    h.hi.move("a", 52, 51);
    vi.advanceTimersByTime(150);
    expect(h.log).toEqual(["start:a"]);
  });

  it("a wheel during the dwell cancels it", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(80);
    h.wheel();
    vi.advanceTimersByTime(200);
    expect(h.log).toEqual([]);
  });

  it("a gesture after start → onEnd, and the first real move after it is ignored", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(150);
    h.hi.gesture();
    expect(h.log).toEqual(["start:a", "end:a"]);
    h.hi.move("a", 40, 40); // the first move after the gesture settles only records the point
    vi.advanceTimersByTime(300);
    expect(h.log).toEqual(["start:a", "end:a"]);
    h.hi.move("a", 41, 40);
    vi.advanceTimersByTime(150);
    expect(h.log).toEqual(["start:a", "end:a", "start:a"]);
  });

  it("one pending intent at a time: entering B cancels A", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(100);
    h.hi.enter("b", 30, 30);
    vi.advanceTimersByTime(100);
    expect(h.log).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(h.log).toEqual(["start:b"]);
  });

  it("entering B while A is hovered ends A first; only one card is ever hovered", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    vi.advanceTimersByTime(150);
    h.hi.enter("b", 300, 10);
    expect(h.log).toEqual(["start:a", "end:a"]);
    vi.advanceTimersByTime(150);
    expect(h.log).toEqual(["start:a", "end:a", "start:b"]);
    expect(h.hi.state().hovered).toBe("b");
  });

  it("dispose() drops everything without calling back", () => {
    const h = harness();
    h.hi.enter("a", 10, 10);
    h.hi.dispose();
    vi.advanceTimersByTime(500);
    expect(h.log).toEqual([]);
  });
});
