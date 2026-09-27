/**
 * Figma's canvas controls (2026-09-16): the pure gesture rules — what a wheel
 * means per device, the zoom about a point, the clock-timed smoother (the
 * same curve whatever the frame rate) — plus the source pins that keep ONE
 * owner of the wheel (React Flow's own scroll handling off, the WebView's zoom
 * hotkeys on with the app's guard installed).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MAX_ZOOM, MIN_ZOOM, ViewportSmoother, ZOOM_STEP, describeIntent, flowPointAt, looksLikeNotch, normalizeDelta, panBy, parseZoomSpeed, smoothStep, wheelIntent, zoomAround, zoomFactorForWheel } from "../src/canvas/gestures";
import { SHORTCUTS } from "../src/shortcuts/keymap";
import { rowBinding } from "../src/shortcuts/coreSurfaces";
import { keyInfoOf } from "../src/shortcuts/keyInfo";
import { wheelMode } from "../src/canvas/canvasInput";

const px = (deltaX: number, deltaY: number, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) => ({ deltaMode: 0, deltaX, deltaY, ctrlKey: false, ...mods });

describe("what a wheel means", () => {
  it("normalizes line / page deltas to pixels and caps a wild event", () => {
    expect(normalizeDelta({ deltaMode: 1, deltaX: 0, deltaY: 3, ctrlKey: false })).toEqual({ dx: 0, dy: 48 });
    expect(normalizeDelta({ deltaMode: 2, deltaX: 0, deltaY: 2, ctrlKey: false })).toEqual({ dx: 0, dy: 400 });
    expect(normalizeDelta(px(0, 9000)).dy).toBe(400);
  });
  it("a notch is a whole ±100 / ±120 on Y alone; a pinch is small and fractional", () => {
    expect(looksLikeNotch(px(0, 100, { ctrlKey: true }))).toBe(true);
    expect(looksLikeNotch(px(0, -120))).toBe(true);
    expect(looksLikeNotch(px(0, -7.3, { ctrlKey: true }))).toBe(false);
    expect(looksLikeNotch(px(3, 40))).toBe(false);
  });
  it("Ctrl / Cmd + wheel and a pinch zoom about the cursor in both modes; a notch is one ZOOM_STEP, a pinch follows its own delta", () => {
    const notch = wheelIntent(px(0, -100, { ctrlKey: true }), "trackpad");
    expect(notch).toMatchObject({ kind: "zoom", source: "wheel" });
    expect(notch && notch.kind === "zoom" ? notch.factor : 0).toBeCloseTo(ZOOM_STEP, 5);
    const pinch = wheelIntent(px(0, -7.3, { ctrlKey: true }), "mouse");
    expect(pinch).toMatchObject({ kind: "zoom", source: "pinch" });
    expect(pinch && pinch.kind === "zoom" ? pinch.factor : 0).toBeCloseTo(Math.exp(0.073), 5);
    expect(wheelIntent(px(0, 50, { metaKey: true }), "trackpad")?.kind).toBe("zoom"); // Cmd on a Mac
    expect(zoomFactorForWheel(px(0, 100), "fast")).toBeLessThan(zoomFactorForWheel(px(0, 100), "slow")); // scrolling down zooms out; fast = further
    expect(zoomFactorForWheel(px(0, 0))).toBe(1);
  });
  it("a plain scroll pans on a trackpad (Figma); Shift turns a one-axis wheel sideways; the mouse mode's wheel zooms", () => {
    expect(wheelIntent(px(4, -12), "trackpad")).toEqual({ kind: "pan", dx: 4, dy: -12 });
    expect(wheelIntent(px(0, 100, { shiftKey: true }), "trackpad")).toEqual({ kind: "pan", dx: 100, dy: 0 });
    expect(wheelIntent(px(0, 100, { shiftKey: true }), "mouse")).toEqual({ kind: "pan", dx: 100, dy: 0 });
    expect(wheelIntent(px(0, 100), "mouse")).toMatchObject({ kind: "zoom", source: "wheel" });
    expect(wheelIntent(px(0, 0), "trackpad")).toBeNull();
    expect(describeIntent(wheelIntent(px(0, -7.3, { ctrlKey: true }), "trackpad"), px(0, -7.3, { ctrlKey: true }), "trackpad")).toMatch(/^pinch ×1\.07\d .*ctrl; trackpad\)$/);
    expect(parseZoomSpeed("fast")).toBe("fast");
    expect(parseZoomSpeed("x")).toBe("normal");
  });
});

describe("the viewport maths", () => {
  it("zoomAround keeps the flow point under the cursor still and clamps to the range", () => {
    const vp = { x: 100, y: 50, zoom: 1 };
    const at = { x: 300, y: 200 };
    const before = flowPointAt(vp, at);
    const after = zoomAround(vp, 2, at);
    expect(after.zoom).toBe(2);
    expect(flowPointAt(after, at)).toEqual(before);
    expect(zoomAround(vp, 1000, at).zoom).toBe(MAX_ZOOM);
    expect(zoomAround(vp, 0.0001, at).zoom).toBe(MIN_ZOOM);
    expect(panBy(vp, 10, -5)).toEqual({ x: 90, y: 55, zoom: 1 });
  });
  it("the smoother eases by the clock: 60 frames of 16.7 ms and 30 frames of 33.3 ms land on the same zoom, and the anchor's flow point never moves", () => {
    const run = (frames: number, dt: number) => {
      const s = new ViewportSmoother({ x: 0, y: 0, zoom: 1 });
      s.zoomBy(2, { x: 400, y: 300 });
      const anchorFlow = flowPointAt(s.viewport, { x: 400, y: 300 });
      let vp = s.viewport;
      for (let i = 0; i < frames; i++) {
        vp = s.step(dt, true);
        expect(flowPointAt(vp, { x: 400, y: 300 }).x).toBeCloseTo(anchorFlow.x, 6);
        expect(flowPointAt(vp, { x: 400, y: 300 }).y).toBeCloseTo(anchorFlow.y, 6);
      }
      return vp.zoom;
    };
    const at60 = run(60, 1000 / 60);
    const at30 = run(30, 1000 / 30);
    expect(at60).toBeCloseTo(at30, 3); // one second either way
    expect(at60).toBeCloseTo(2, 3); // and settled by then
    expect(smoothStep(0, 1, 70)).toBeCloseTo(1 - Math.exp(-1), 6);
    expect(smoothStep(0, 1, 5000)).toBeCloseTo(smoothStep(0, 1, 100), 6); // a stalled tab does not jump further than 100 ms worth
  });
  it("smooth off lands at once; a pan is instant and carries the anchor; zoomBy stacks on the target", () => {
    const s = new ViewportSmoother({ x: 0, y: 0, zoom: 1 });
    s.zoomBy(1.5, { x: 0, y: 0 });
    s.zoomBy(2, { x: 0, y: 0 });
    expect(s.target).toBe(3);
    expect(s.step(16, false).zoom).toBe(3);
    expect(s.settled()).toBe(true);
    s.panBy(20, 10);
    expect(s.viewport).toEqual({ x: -20, y: -10, zoom: 3 });
    expect(s.step(16, true)).toEqual({ x: -20, y: -10, zoom: 3 });
    s.reset({ x: 5, y: 5, zoom: 1 });
    expect(s.viewport.zoom).toBe(1);
    expect(s.target).toBe(1);
  });
});

describe("Figma's keys", () => {
  const ev = (p: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...p }) as KeyboardEvent;
  const find = (keys: string) => SHORTCUTS.find((s) => s.keys === keys)!;
  it("Z is the zoom tool, Shift + 0 / 1 / 2 by physical key or produced character, plain + and - zoom", () => {
    expect(find("Z").command).toEqual({ name: "tool.set", params: { tool: "zoom" } });
    expect(find("Z").surface).toBe("canvas"); // the cheatsheet groups it under the Canvas surface
    expect(find("Z").match(ev({ key: "z" }))).toBe(true);
    expect(find("Z").match(ev({ key: "Z", shiftKey: true }))).toBe(false);
    expect(find("Shift + 1").match(ev({ key: "!", code: "Digit1", shiftKey: true }))).toBe(true);
    expect(find("Shift + 1").match(ev({ key: "1", shiftKey: true }))).toBe(true);
    expect(find("Shift + 1").match(ev({ key: "1" }))).toBe(false);
    expect(find("Shift + 2").match(ev({ key: "@", code: "Digit2", shiftKey: true }))).toBe(true);
    expect(find("Shift + 0").match(ev({ key: ")", code: "Digit0", shiftKey: true }))).toBe(true);
    expect(find("+ / Ctrl + =").match(ev({ key: "=" }))).toBe(true);
    expect(find("+ / Ctrl + =").match(ev({ key: "+", ctrlKey: true }))).toBe(true);
    expect(find("- / Ctrl + -").match(ev({ key: "-" }))).toBe(true);
    expect(find("Ctrl + 0").match(ev({ key: "0", ctrlKey: true }))).toBe(true);
  });
  it("the arrows nudge (1 px, Shift 10 px) through the canvas surface's nudge row; Ctrl + arrows are not a nudge", () => {
    const nudge = find("Arrows");
    expect(nudge.surface).toBe("canvas");
    expect(nudge.repeat).toBe("allow"); // a held arrow keeps nudging
    const b = rowBinding(nudge);
    const at = { owner: "canvas", surface: "canvas" };
    expect(b.run!(keyInfoOf(ev({ key: "ArrowLeft" })), at)).toEqual({ command: "canvas.nudgeSelection", params: { dx: -1, dy: 0 } });
    expect(b.run!(keyInfoOf(ev({ key: "ArrowDown", shiftKey: true })), at)).toEqual({ command: "canvas.nudgeSelection", params: { dx: 0, dy: 10 } });
    expect(nudge.match(ev({ key: "ArrowLeft", ctrlKey: true }))).toBe(false);
  });
});

describe("what a plain wheel does comes from the setting, never the device guess", () => {
  it("wheelMode is trackpad (scroll pans) unless the user chose mouse; the engine reads wheelMode, not the detector", () => {
    expect(wheelMode()).toBe("trackpad"); // the default setting is auto → pans, whatever the classifier thinks
    const engine = readFileSync("src/canvas/useGestures.ts", "utf8");
    expect(engine).toContain("wheelMode()");
    expect(engine).not.toContain("currentInputMode()");
  });
});

describe("one owner of the wheel (source pins)", () => {
  const flow = readFileSync("src/canvas/FlowCanvas.tsx", "utf8");
  const props = readFileSync("src/canvas/flowProps.ts", "utf8");
  const handlers = readFileSync("src/canvas/flowHandlers.ts", "utf8");
  const conf = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8")) as { app: { windows: { zoomHotkeysEnabled?: boolean }[] } };
  const shell = readFileSync("src/BrollCanvasApp.tsx", "utf8");
  it("FlowCanvas hands wheels to the gesture engine; React Flow's own scroll handling is off, its touch pinch stays; the zoom range is the shared one", () => {
    expect(flow).toContain("useCanvasGestures(rfStore)");
    expect(flow).toContain("{...RF_STATIC}"); // C1: the stable props live in flowProps.ts, the handlers in flowHandlers.ts
    expect(props).toMatch(/panOnScroll: false/);
    expect(props).toMatch(/zoomOnScroll: false/);
    expect(props).toMatch(/zoomOnPinch: true/);
    expect(props).toMatch(/minZoom: MIN_ZOOM/);
    expect(props).toMatch(/maxZoom: MAX_ZOOM/);
    expect(handlers).toContain("isGestureActive()");
    expect(flow).toContain("<ZoomToolOverlay />");
  });
  it("the WebView's zoom hotkeys are on (touchpad pinches need it on Windows) AND the app installs its zoom guard — never one without the other", () => {
    expect(conf.app.windows[0].zoomHotkeysEnabled).toBe(true);
    expect(shell).toContain("installZoomGuard()");
  });
});

describe("the context menu stays on screen (2026-09-17)", () => {
  it("clampToWindow moves a box up / left so it never runs past the window, never past the margin", async () => {
    const { clampToWindow } = await import("../src/canvas/ContextMenu");
    expect(clampToWindow(100, 100, 200, 300, 1000, 800)).toEqual({ left: 100, top: 100 });
    expect(clampToWindow(900, 700, 200, 300, 1000, 800)).toEqual({ left: 792, top: 492 });
    expect(clampToWindow(-20, -20, 200, 300, 1000, 800)).toEqual({ left: 8, top: 8 });
    expect(clampToWindow(500, 500, 2000, 2000, 1000, 800)).toEqual({ left: 8, top: 8 }); // too big: pinned to the corner, the box itself scrolls
  });
});
