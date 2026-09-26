/**
 * FP2-3 — trackpad navigation: the wheel classifier and the detector are pure,
 * so the rule that flips the canvas between "scroll zooms" and "swipe pans" is
 * pinned here; the settings spec exists under the kernel pseudo-plugin; the
 * canvas reads the mode through the hook (source pin).
 */
import { describe, expect, it } from "vitest";
import { classifyWheel, createInputDetector, effectiveInputMode, parseCanvasInputSetting, CANVAS_INPUT_KEY } from "../src/canvas/canvasInput";

const SOURCES = import.meta.glob("/src/canvas/{FlowCanvas.tsx,flowProps.ts}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const px = (deltaX: number, deltaY: number, ctrlKey = false) => ({ deltaMode: 0, deltaX, deltaY, ctrlKey });

describe("classifyWheel", () => {
  it("a wheel notch (whole ±100 / ±120 on Y, pixel mode) is a mouse; line / page mode is a mouse", () => {
    expect(classifyWheel(px(0, 100))).toBe("mouse");
    expect(classifyWheel(px(0, -120))).toBe("mouse");
    expect(classifyWheel({ deltaMode: 1, deltaX: 0, deltaY: 3, ctrlKey: false })).toBe("mouse");
  });
  it("small, fractional or two-axis deltas are a trackpad", () => {
    expect(classifyWheel(px(0, 12))).toBe("trackpad");
    expect(classifyWheel(px(0, -33.5))).toBe("trackpad");
    expect(classifyWheel(px(4, 0))).toBe("trackpad");
    expect(classifyWheel(px(-8, 120))).toBe("trackpad");
  });
  it("a pinch (Ctrl + wheel) and an empty event say nothing", () => {
    expect(classifyWheel(px(0, 100, true))).toBeNull();
    expect(classifyWheel(px(0, -7.3, true))).toBeNull();
    expect(classifyWheel(px(0, 0))).toBeNull();
  });
});

describe("createInputDetector", () => {
  it("starts as a mouse, flips on a majority of trackpad opinions, flips back on wheel notches, ignores pinches", () => {
    const d = createInputDetector(4);
    expect(d.mode).toBe("mouse");
    expect(d.feed(px(0, 100, true))).toBe("mouse"); // a pinch is no opinion
    d.feed(px(2, 6));
    expect(d.feed(px(1, 9))).toBe("trackpad"); // 2 of 2
    d.feed(px(0, 100));
    expect(d.mode).toBe("trackpad"); // 2 vs 1
    d.feed(px(0, 100));
    expect(d.mode).toBe("trackpad"); // 2 vs 2: a tie keeps the current mode
    expect(d.feed(px(0, -100))).toBe("mouse"); // the window is 4: three notches now
  });
});

describe("the setting", () => {
  it("parses garbage as auto; auto follows the detector, an explicit choice wins", () => {
    expect(parseCanvasInputSetting(undefined)).toBe("auto");
    expect(parseCanvasInputSetting("bicycle")).toBe("auto");
    expect(parseCanvasInputSetting("trackpad")).toBe("trackpad");
    expect(effectiveInputMode("auto", "trackpad")).toBe("trackpad");
    expect(effectiveInputMode("mouse", "trackpad")).toBe("mouse");
    expect(effectiveInputMode("trackpad", "mouse")).toBe("trackpad");
    expect(CANVAS_INPUT_KEY).toBe("canvasInput");
  });
  it("the canvas reads the hook and hands the mode to ReactFlow's wheel props", () => {
    const src = SOURCES["/src/canvas/FlowCanvas.tsx"];
    const props = SOURCES["/src/canvas/flowProps.ts"]; // C1: the stable props live in RF_STATIC
    // 2026-09-16: the mode is read per wheel event by the gesture engine (currentInputMode); React Flow's own scroll props are off
    expect(src).toContain("useCanvasGestures(rfStore)");
    expect(props).toMatch(/panOnScroll: false/);
    expect(props).toMatch(/zoomOnScroll: false/);
  });
});
