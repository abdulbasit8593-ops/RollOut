import { afterEach, describe, expect, it, vi } from "vitest";
import { createEventHub, matchesPattern } from "../src/kernel/events/hub";
import { EVENT_NAMES, isKnownEventName } from "../src/kernel/protocol/events";

describe("event hub — subscribe and deliver", () => {
  it("delivers in a microtask: the emitter's synchronous code finishes first, then listeners, in emit order", async () => {
    const hub = createEventHub();
    const seq: string[] = [];
    hub.on("canvas.saved", (e) => seq.push(`saved:${(e.payload as { canvasId: string }).canvasId}`));
    hub.emit("canvas.saved", { canvasId: "a" });
    hub.emit("canvas.saved", { canvasId: "b" });
    seq.push("sync");
    await Promise.resolve();
    expect(seq).toEqual(["sync", "saved:a", "saved:b"]);
  });

  it("patterns: exact, namespace.*, and *; unsubscribe works; counts are right", async () => {
    const hub = createEventHub();
    const got: string[] = [];
    const offExact = hub.on("canvas.saved", (e) => got.push(`exact:${e.name}`));
    hub.on("canvas.*", (e) => got.push(`ns:${e.name}`));
    hub.on("*", (e) => got.push(`all:${e.name}`));
    hub.emit("canvas.saved", {});
    hub.emit("run.finished", {});
    await Promise.resolve();
    expect(got).toEqual(["exact:canvas.saved", "ns:canvas.saved", "all:canvas.saved", "all:run.finished"]);
    expect(hub.listenerCount("canvas.saved")).toBe(1);
    offExact();
    expect(hub.listenerCount("canvas.saved")).toBe(0);
    expect(hub.listenerCount()).toBe(2);
    expect(matchesPattern("gen.*", "gen.run")).toBe(true);
    expect(matchesPattern("gen.*", "genx.run")).toBe(false);
    expect(matchesPattern("*", "anything.here")).toBe(true);
  });

  it("ctx passes through untouched and the envelope is canonical (no ctx key when none given)", async () => {
    const hub = createEventHub();
    const seen: unknown[] = [];
    hub.on("*", (e) => seen.push(e));
    const env = hub.emit("run.progress", { pct: 5 }, { runId: "r1", nodeId: "n1" });
    hub.emit("run.finished", { ok: true });
    await Promise.resolve();
    expect(env).toMatchObject({ name: "run.progress", payload: { pct: 5 }, ctx: { runId: "r1", nodeId: "n1" } });
    expect(env.id.startsWith("evt_")).toBe(true);
    expect("ctx" in (seen[1] as object)).toBe(false);
  });

  it("a throwing listener is contained: the others still run and emit never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hub = createEventHub();
    const got: string[] = [];
    hub.on("*", () => {
      throw new Error("boom");
    });
    hub.on("*", (e) => got.push(e.name));
    expect(() => hub.emit("plugin.failed", {})).not.toThrow();
    await Promise.resolve();
    expect(got).toEqual(["plugin.failed"]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("emitSync delivers before emit returns", () => {
    const hub = createEventHub();
    let n = 0;
    hub.on("work.pendingChanged", (e) => (n += (e.payload as { delta: number }).delta));
    hub.emitSync("work.pendingChanged", { delta: 3 });
    expect(n).toBe(3);
  });

  it("rejects a bad name and (in DEV) a payload that is not plain data", () => {
    const hub = createEventHub({ guardPayloads: true });
    expect(() => hub.emit("bad name" as never, {})).toThrowError(expect.objectContaining({ code: "BAD_EVENT_NAME" }));
    expect(() => hub.emit("media.urlMinted", { blob: new Blob(["x"]) })).toThrowError(expect.objectContaining({ code: "BAD_PAYLOAD" }));
    const lax = createEventHub({ guardPayloads: false });
    expect(() => lax.emit("media.urlMinted", { d: new Date() })).not.toThrow();
  });

  it("the catalog gained the ingest events", () => {
    expect(EVENT_NAMES).toContain("ingest.dropped");
    expect(EVENT_NAMES).toContain("ingest.probed");
    expect(isKnownEventName("ingest.probed")).toBe(true);
  });
});

describe("event hub — emitThrottled (fake timers)", () => {
  afterEach(() => vi.useRealTimers());

  it("coalesces a burst into ≤ 1 delivery per window and keeps the LAST payload", async () => {
    vi.useFakeTimers();
    const hub = createEventHub();
    const got: number[] = [];
    hub.on("canvas.changed", (e) => got.push((e.payload as { rev: number }).rev));
    for (let rev = 1; rev <= 300; rev++) {
      hub.emitThrottled("c1", "canvas.changed", { canvasId: "c1", rev }, undefined, 100);
      vi.advanceTimersByTime(10); // 300 bumps over 3 s — the drag case (C9)
    }
    hub.flushThrottled();
    vi.useRealTimers();
    await Promise.resolve();
    expect(got.length).toBeLessThanOrEqual(31);
    expect(got.length).toBeGreaterThanOrEqual(28);
    expect(got.at(-1)).toBe(300);
    for (let i = 1; i < got.length; i++) expect(got[i]).toBeGreaterThan(got[i - 1]);
  });

  it("keys are independent and flushThrottled delivers what is pending", async () => {
    vi.useFakeTimers();
    const hub = createEventHub();
    const got: string[] = [];
    hub.on("canvas.changed", (e) => got.push((e.payload as { canvasId: string }).canvasId));
    hub.emitThrottled("a", "canvas.changed", { canvasId: "a" });
    hub.emitThrottled("b", "canvas.changed", { canvasId: "b" });
    hub.flushThrottled();
    vi.useRealTimers();
    await Promise.resolve();
    expect(got.sort()).toEqual(["a", "b"]);
    vi.useFakeTimers();
    hub.emitThrottled("a", "canvas.changed", { canvasId: "a" });
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
    await Promise.resolve();
    expect(got).toHaveLength(3);
  });
});

describe("event hub — review hardening", () => {
  it("a double-called unsubscribe never tears down a later subscription under the same pattern", async () => {
    const hub = createEventHub();
    const got: string[] = [];
    const offA = hub.on("canvas.saved", () => got.push("a"));
    offA();
    hub.on("canvas.saved", () => got.push("b"));
    offA(); // stale disposer, called again
    expect(hub.listenerCount("canvas.saved")).toBe(1);
    hub.emit("canvas.saved", {});
    await Promise.resolve();
    expect(got).toEqual(["b"]);
  });

  it("flushThrottledKey delivers one pending key and leaves the others; emitThrottled validates eagerly", async () => {
    vi.useFakeTimers();
    const hub = createEventHub({ guardPayloads: true });
    const got: string[] = [];
    hub.on("canvas.changed", (e) => got.push((e.payload as { canvasId: string }).canvasId));
    hub.emitThrottled("a", "canvas.changed", { canvasId: "a" });
    hub.emitThrottled("b", "canvas.changed", { canvasId: "b" });
    hub.flushThrottledKey("a");
    hub.flushThrottledKey("nope"); // no-op
    vi.useRealTimers();
    await Promise.resolve();
    expect(got).toEqual(["a"]);
    expect(() => hub.emitThrottled("x", "canvas.changed", { blob: new Blob(["x"]) })).toThrowError(expect.objectContaining({ code: "BAD_PAYLOAD" }));
    hub.flushThrottled();
    await Promise.resolve();
    expect(got.sort()).toEqual(["a", "b"]);
  });

  it("warns (DEV) about an unknown name in a core namespace — a typo, not a plugin", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hub = createEventHub({ guardPayloads: true });
    hub.emit("canvas.change" as never, {}); // missing the trailing d
    hub.emit("weatherGen.fetched", {}); // plugin namespace: silent
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("canvas.change");
    warn.mockRestore();
  });
});
