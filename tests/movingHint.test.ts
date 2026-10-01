/**
 * The moving hint (rebuild step R2): while the canvas viewport moves it is ONE
 * compositor layer (`is-moving` on React Flow's root: will-change + the plate
 * around the whole graph), released MOVING_HOLD_MS after the move, and only on
 * a GPU-composited WebView.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMovingHint, driftedTooFar, driftFor, hintFits, HINT_MAX_DEVICE_PX, MAX_SCALE_DRIFT, MIN_SCALE_DRIFT, TILE_BUDGET_PX, MOVING_CLASS, MOVING_HOLD_MS, PLATE_MARGIN, worldBox, type MovingRoot } from "../src/canvas/shell/movingHint";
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

/** a hand-cranked requestAnimationFrame */
function fakeRaf() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    raf: (cb: () => void) => {
      const id = next++;
      pending.set(id, cb);
      return id;
    },
    cancelRaf: (h: unknown) => void pending.delete(h as number),
    frame: () => {
      const all = [...pending.values()];
      pending.clear();
      for (const cb of all) cb();
    },
    pending: () => pending.size,
  };
}

describe("the drift bound (a long zoom gesture never holds a layer at a stale scale)", () => {
  it("driftedTooFar is a zoom-OUT ratio, strictly past the bound; zooming in never drifts; a non-positive zoom never drifts", () => {
    expect(driftedTooFar(1, 4)).toBe(false); // zooming in: fewer tiles, never a memory risk
    expect(driftedTooFar(1.6, 1.6 / 1.5, 1.5)).toBe(false);
    expect(driftedTooFar(1.6, 1.0, 1.5)).toBe(true);
    expect(driftedTooFar(1.6, 1.0)).toBe(false); // the default bound is MAX_SCALE_DRIFT (2)
    expect(driftedTooFar(1.6, 0.79)).toBe(true);
    expect(driftedTooFar(0, 1)).toBe(false);
    expect(driftedTooFar(1, NaN)).toBe(false);
  });

  it("past the drift the class goes for ONE frame and comes back with the current zoom as the new base; within it nothing changes", () => {
    const r = fakeRoot();
    const t = fakeTimers();
    const f = fakeRaf();
    let zoom = 1.6;
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => null, scale: () => zoom, maxDrift: () => 1.5, setTimer: t.setTimer, clearTimer: t.clearTimer, raf: f.raf, cancelRaf: f.cancelRaf });
    hint.start();
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    zoom = 1.2; // 1.33x out: inside the bound
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    expect(hint.refreshes()).toBe(0);
    zoom = 1.0; // 1.6x out from 1.6: past the bound
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(false); // released for one frame: this frame re-rasters at 1.0
    expect(hint.on()).toBe(true); // the move is still on
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(true); // made again
    expect(hint.refreshes()).toBe(1);
    zoom = 0.7; // 1.43x from the NEW base 1.0: inside
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    zoom = 0.6; // 1.67x: past again
    f.frame();
    f.frame();
    expect(hint.refreshes()).toBe(2);
    zoom = 1.5; // zooming IN past the ratio does NOT remake it (the layer only grows on screen)
    f.frame();
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(true);
    expect(hint.refreshes()).toBe(2);
    hint.end();
    t.fire();
    expect(r.classes.has(MOVING_CLASS)).toBe(false);
    expect(f.pending()).toBe(0); // no watch outlives the move
  });

  it("a move that ends while the layer is released never brings the class back; no zoom reader = no watch", () => {
    const r = fakeRoot();
    const t = fakeTimers();
    const f = fakeRaf();
    let zoom = 2;
    const hint = createMovingHint({ root: () => r.root, allowed: () => true, world: () => null, scale: () => zoom, holdMs: 0, setTimer: t.setTimer, clearTimer: t.clearTimer, raf: f.raf, cancelRaf: f.cancelRaf });
    hint.start();
    zoom = 0.5;
    f.frame(); // released
    hint.end(); // holdMs 0: dropped now
    f.frame();
    expect(r.classes.has(MOVING_CLASS)).toBe(false);
    expect(f.pending()).toBe(0);

    const r2 = fakeRoot();
    const f2 = fakeRaf();
    const plain = createMovingHint({ root: () => r2.root, allowed: () => true, world: () => null, raf: f2.raf, cancelRaf: f2.cancelRaf });
    plain.start();
    expect(f2.pending()).toBe(0);
    plain.dispose();
  });

  it("driftFor gives the zoom-out a window may take before the layer's tiles pass the budget: 2 on a 4K screen, tighter on a denser one, never under 1.25", () => {
    expect(TILE_BUDGET_PX).toBe(4 * 3840 * 2160);
    expect(driftFor(3840 * 2160)).toBe(MAX_SCALE_DRIFT); // a 4K screen (the measured case: 0 out-of-memory signals at 2)
    expect(driftFor(1920 * 1080)).toBe(MAX_SCALE_DRIFT); // smaller screens: capped at 2
    expect(driftFor(5760 * 3240)).toBeCloseTo(Math.sqrt(TILE_BUDGET_PX / (5760 * 3240)), 6); // 3x a 1080p window: ~1.33
    expect(driftFor(7680 * 4320 * 4)).toBe(MIN_SCALE_DRIFT); // huge: never tighter than 1.25
    expect(driftFor(0)).toBe(MAX_SCALE_DRIFT);
  });

  it("the app passes React Flow's live zoom to the hint (src/canvas/shell/lod.ts)", () => {
    const src = readFileSync("src/canvas/shell/lod.ts", "utf8");
    expect(src).toMatch(/scale: \(\) => getRf\(\)\?\.getZoom\(\)/);
    expect(src).toContain("maxDrift: () => driftFor(windowDevicePx())");
    expect(src).toContain("allowed: () => hintAllowed(compositingPath()) && hintFits(windowDevicePx())");
  });

  it("the hint runs only on a window no denser than 10 Mpx: a 4K screen and the laptop's 2560x1600 fit, a 5K or a 3x-scaled window does not", () => {
    expect(HINT_MAX_DEVICE_PX).toBe(10_000_000);
    expect(hintFits(3840 * 2160)).toBe(true); // a maximized 4K window (measured: 0 out-of-memory signals)
    expect(hintFits(2560 * 1600)).toBe(true);
    expect(hintFits(4800 * 2700)).toBe(false); // 13 Mpx: 28 signals with the hint
    expect(hintFits(5760 * 3240)).toBe(false); // 18.7 Mpx: 212 with it, 0 without
    expect(hintFits(0)).toBe(true);
  });
});
