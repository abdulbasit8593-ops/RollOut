/**
 * The moving hint (rebuild step R2): while the canvas viewport moves it is ONE
 * compositor layer (`is-moving` on React Flow's root: will-change + the plate
 * around the whole graph), released MOVING_HOLD_MS after the move, and only on
 * a GPU-composited WebView.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMovingHint, MOVING_CLASS, MOVING_HOLD_MS, PLATE_MARGIN, worldBox, type MovingRoot } from "../src/canvas/shell/movingHint";
import { hintAllowed, probeCompositing } from "../src/canvas/compositing";

function fakeRoot() {
  const classes = new Set<string>();
  const vars = new Map<string, string>();
  const root: MovingRoot = {
    classList: { add: (c) => void classes.add(c), remove: (c) => void classes.delete(c) },
    style: { setProperty: (k, v) => void vars.set(k, v) },
  };
  return { root, classes, vars };
}

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  const delays: number[] = [];
  return {
    setTimer: (cb: () => void, ms: number) => {
      delays.push(ms);
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    clearTimer: (h: unknown) => void pending.delete(h as number),
    fire: () => {
      const all = [...pending.values()];
      pending.clear();
      for (const cb of all) cb();
    },
    pending: () => pending.size,
    delays,
  };
}

describe("createMovingHint", () => {
  it("a move adds the class and writes the plate around the graph; its end drops the class MOVING_HOLD_MS later", () => {
    const r = fakeRoot();
    const t = fakeTimers();
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => ({ x: -10, y: -20, w: 300, h: 400 }), setTimer: t.setTimer, clearTimer: t.clearTimer });
    hint.start();
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    expect(Object.fromEntries(r.vars)).toEqual({ "--plate-x": "-10px", "--plate-y": "-20px", "--plate-w": "300px", "--plate-h": "400px" });
    hint.start(); // idempotent while it runs
    hint.end();
    expect(r.classes.has(MOVING_CLASS)).toBe(true); // held
    expect(t.delays).toEqual([MOVING_HOLD_MS]);
    t.fire();
    expect(r.classes.has(MOVING_CLASS)).toBe(false);
    expect(hint.on()).toBe(false);
  });

  it("a move that starts during the hold keeps the layer (no drop, no second write)", () => {
    const r = fakeRoot();
    const t = fakeTimers();
    let worldCalls = 0;
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => (worldCalls++, null), setTimer: t.setTimer, clearTimer: t.clearTimer });
    hint.start();
    hint.end();
    hint.start();
    expect(t.pending()).toBe(0);
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    expect(worldCalls).toBe(1);
    expect(r.vars.size).toBe(0); // an empty graph writes no plate (the CSS fallback box stands)
  });

  it("does nothing on a software-composited WebView, without a root, or after dispose", () => {
    const r = fakeRoot();
    const off = createMovingHint({ root: () => r.root, allowed: () => false, world: () => null });
    off.start();
    expect(r.classes.size).toBe(0);
    const none = createMovingHint({ root: () => null, allowed: () => true, world: () => null });
    none.start();
    none.end();
    expect(none.on()).toBe(false);
    const t = fakeTimers();
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => null, setTimer: t.setTimer, clearTimer: t.clearTimer });
    hint.start();
    hint.end();
    hint.dispose();
    expect(r.classes.has(MOVING_CLASS)).toBe(false);
    expect(t.pending()).toBe(0);
  });

  it("holdMs 0 drops the class at the end of the move", () => {
    const r = fakeRoot();
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => null, holdMs: 0 });
    hint.start();
    hint.end();
    expect(r.classes.has(MOVING_CLASS)).toBe(false);
  });
});

describe("worldBox", () => {
  it("is the declared boxes' bounds plus the plate margin; null for an empty graph", () => {
    expect(worldBox([])).toBeNull();
    const box = worldBox([
      { position: { x: 100, y: 50 }, width: 200, height: 100 },
      { position: { x: -40, y: 300 }, width: 10, height: 20 },
      { position: { x: Number.NaN, y: 0 } },
    ]);
    expect(box).toEqual({ x: -40 - PLATE_MARGIN, y: 50 - PLATE_MARGIN, w: 340 + 2 * PLATE_MARGIN, h: 270 + 2 * PLATE_MARGIN });
  });
});

describe("the compositing probe (WebGPU's adapter answer, no context)", () => {
  it("a hardware adapter is a GPU; null, a fallback adapter or a throw is software; no WebGPU is assumed a GPU", async () => {
    expect(await probeCompositing({ requestAdapter: async () => ({ info: { isFallbackAdapter: false } }) })).toBe("gpu");
    expect(await probeCompositing({ requestAdapter: async () => ({}) })).toBe("gpu");
    expect(await probeCompositing({ requestAdapter: async () => null })).toBe("software");
    expect(await probeCompositing({ requestAdapter: async () => ({ isFallbackAdapter: true }) })).toBe("software");
    expect(await probeCompositing({ requestAdapter: async () => ({ info: { isFallbackAdapter: true } }) })).toBe("software");
    expect(await probeCompositing({ requestAdapter: () => Promise.reject(new Error("blocked")) })).toBe("software");
    expect(await probeCompositing(undefined)).toBe("no-webgpu");
  });

  it("the hint runs on a GPU or without WebGPU; never while pending or on software", () => {
    expect(hintAllowed("gpu")).toBe(true);
    expect(hintAllowed("no-webgpu")).toBe(true);
    expect(hintAllowed("pending")).toBe(false);
    expect(hintAllowed("software")).toBe(false);
  });
});

describe("the wiring", () => {
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

  it("the gesture engine starts the hint on a gesture's first event and ends it when the gesture settles; React Flow's own moves too", () => {
    const g = code("src/canvas/useGestures.ts");
    expect(g).toMatch(/if \(!active\) \{[\s\S]*?viewportMoveStarted\(\);[\s\S]*?\}/);
    expect(g).toMatch(/setInteracting\(false\);\s*viewportMoveEnded\(\);/);
    const h = code("src/canvas/flowHandlers.ts");
    expect(h).toMatch(/export function onMoveStart\(\): void \{[\s\S]*?viewportMoveStarted\(\);[\s\S]*?\n\}/);
    expect(h).toMatch(/export function onMoveEnd\([\s\S]*?viewportMoveEnded\(\);[\s\S]*?\n\}/);
  });

  it("the layer exists only under the moving class: will-change and the plate never sit on the viewport at rest", () => {
    const css = readFileSync("src/styles.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const viewportRules = [...css.matchAll(/([^{}]*\.react-flow__viewport[^{]*)\{([^}]*)\}/g)];
    const withHint = viewportRules.filter(([, , body]) => /will-change|content:/.test(body));
    expect(withHint.length).toBe(2);
    for (const [, sel] of withHint) expect(sel.trim()).toMatch(/^\.react-flow\.is-moving \.react-flow__viewport(::before)?$/);
  });
});
