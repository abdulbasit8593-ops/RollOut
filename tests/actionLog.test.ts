import { describe, expect, it, vi } from "vitest";
import { ACTION_LOG_LIMIT, createActionLog, summarizeParams, type ActionEntry } from "../src/kernel/commands/actionLog";

const entry = (i: number, ok = true): ActionEntry => ({
  id: `cmd_${i}`,
  name: "canvas.undo",
  source: "ui",
  ts: i,
  durationMs: 1,
  ok,
  undo: "none",
  params: {},
});

describe("action log", () => {
  it("keeps at most 200 entries, oldest dropped, newest last", () => {
    const log = createActionLog();
    for (let i = 0; i < ACTION_LOG_LIMIT + 5; i++) log.append(entry(i));
    expect(log.entries()).toHaveLength(ACTION_LOG_LIMIT);
    expect(log.entries()[0].id).toBe("cmd_5");
    expect(log.latest()?.id).toBe(`cmd_${ACTION_LOG_LIMIT + 4}`);
  });

  it("returns a stable array reference between appends (useSyncExternalStore contract) and notifies subscribers", () => {
    const log = createActionLog(3);
    const a = log.entries();
    expect(log.entries()).toBe(a);
    const fn = vi.fn();
    const off = log.subscribe(fn);
    log.append(entry(1));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(log.entries()).not.toBe(a);
    off();
    log.append(entry(2));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("records failures as entries too and clear() empties it", () => {
    const log = createActionLog();
    log.append({ ...entry(1, false), error: { code: "BAD_PARAMS", message: "nope" } });
    expect(log.latest()?.ok).toBe(false);
    expect(log.latest()?.error?.code).toBe("BAD_PARAMS");
    log.clear();
    expect(log.entries()).toEqual([]);
  });
});

describe("summarizeParams", () => {
  it("cuts long strings, long arrays and deep objects but keeps counts", () => {
    expect(summarizeParams({ a: 1, b: "x".repeat(300) })).toEqual({ a: 1, b: `${"x".repeat(200)}… (+100 chars)` });
    expect(summarizeParams(Array.from({ length: 8 }, (_, i) => i))).toEqual([0, 1, 2, 3, 4, "… (+3 more)"]);
    expect(summarizeParams({ l1: { l2: { l3: { l4: 1 } } } })).toEqual({ l1: { l2: { l3: "{…}" } } });
    expect(summarizeParams(null)).toBeNull();
  });
});
