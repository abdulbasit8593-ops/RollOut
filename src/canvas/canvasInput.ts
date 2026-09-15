/**
 * Canvas input device (FP2-3): a mouse WHEEL wants "scroll = zoom"; a
 * TRACKPAD wants "two-finger swipe = pan, pinch = zoom" — the one thing that
 * made the canvas hard to use on a laptop. The kernel setting
 * `kernel.canvasInput` is `auto` (default) / `mouse` / `trackpad`; in `auto`
 * the classifier below reads the wheel events themselves: a wheel notch is a
 * whole ±100 (Chromium) or ±120 (Windows) on the Y axis in pixel mode, while a
 * trackpad sends small, often fractional deltas, both axes at once, and its
 * pinch arrives as a Ctrl+wheel (which both modes zoom with). Pure functions
 * first (tested headless), then the live detector and the hook the canvas
 * reads.
 */
import { create } from "zustand";
import { settingsService } from "../kernel/services/settings";
import { on } from "../kernel/events/hub";

export type CanvasInputMode = "mouse" | "trackpad";
export type CanvasInputSetting = "auto" | CanvasInputMode;
export const CANVAS_INPUT_KEY = "canvasInput";
export const CANVAS_INPUT_OPTIONS: CanvasInputSetting[] = ["auto", "mouse", "trackpad"];

export interface WheelLike {
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
}

/** what one wheel event says about the device; null = no opinion (a pinch / Ctrl+wheel, or an empty event) */
export function classifyWheel(e: WheelLike): CanvasInputMode | null {
  if (e.ctrlKey) return null; // a pinch (Chromium synthesises Ctrl+wheel) or a deliberate zoom — says nothing about the device
  if (e.deltaMode !== 0) return "mouse"; // line / page deltas only come from wheels
  const ax = Math.abs(e.deltaX);
  const ay = Math.abs(e.deltaY);
  if (ax === 0 && ay === 0) return null;
  if (ax > 0) return "trackpad"; // a horizontal component: two fingers (a tilt wheel is rare and forgivable)
  if (!Number.isInteger(ay)) return "trackpad"; // fractional = a high-resolution touch surface
  if (ay < 40) return "trackpad"; // a wheel notch is 100 / 120; touch deltas are small
  return "mouse";
}

/** majority of the last few opinions, ties keep the current mode — so one odd event never flips the canvas */
export function createInputDetector(windowSize = 4, initial: CanvasInputMode = "mouse") {
  const recent: CanvasInputMode[] = [];
  let mode = initial;
  return {
    get mode() {
      return mode;
    },
    feed(e: WheelLike): CanvasInputMode {
      const c = classifyWheel(e);
      if (!c) return mode;
      recent.push(c);
      if (recent.length > windowSize) recent.shift();
      const tp = recent.filter((x) => x === "trackpad").length;
      const ms = recent.length - tp;
      if (tp > ms) mode = "trackpad";
      else if (ms > tp) mode = "mouse";
      return mode;
    },
  };
}

export function parseCanvasInputSetting(v: unknown): CanvasInputSetting {
  return v === "mouse" || v === "trackpad" ? v : "auto";
}

/** the effective mode for a setting + what the detector saw */
export function effectiveInputMode(setting: CanvasInputSetting, detected: CanvasInputMode): CanvasInputMode {
  return setting === "auto" ? detected : setting;
}

/* ------------------------------------------------------------------ the live binding */

interface InputLive {
  detected: CanvasInputMode;
  setting: CanvasInputSetting;
}

const useInputLive = create<InputLive>(() => ({ detected: "mouse", setting: "auto" }));
const detector = createInputDetector();
let armed = false;

function readSetting(): CanvasInputSetting {
  try {
    return parseCanvasInputSetting(settingsService.get<string>("kernel", CANVAS_INPUT_KEY));
  } catch {
    return "auto";
  }
}

/** one passive capture-phase wheel listener app-wide; the detector's opinion lands in the live store */
function arm(): void {
  if (armed || typeof window === "undefined") return;
  armed = true;
  useInputLive.setState({ setting: readSetting() });
  window.addEventListener(
    "wheel",
    (e) => {
      const next = detector.feed(e);
      if (next !== useInputLive.getState().detected) useInputLive.setState({ detected: next });
    },
    { capture: true, passive: true },
  );
  on("settings.changed", (e) => {
    const p = e.payload as { pluginId?: string; key?: string } | undefined;
    if (p?.pluginId === "kernel" && p.key === CANVAS_INPUT_KEY) useInputLive.setState({ setting: readSetting() });
  });
}

/** the mode right now, for code that runs per wheel event (the gesture engine) — arms the detector on first use */
export function currentInputMode(): CanvasInputMode {
  arm();
  const s = useInputLive.getState();
  return effectiveInputMode(s.setting, s.detected);
}

/**
 * What a PLAIN wheel does (2026-09-16 fix): pans, unless the user chose
 * "mouse" in Settings. The detector's guess is never used for this — on the
 * user's laptop a two-finger scroll arrived as whole ±100 notches, the
 * classifier called it a mouse, and every pan zoomed in and out. Figma pans on
 * a plain scroll whatever the device; the guess only labels the card now.
 */
export function wheelMode(): CanvasInputMode {
  arm();
  return useInputLive.getState().setting === "mouse" ? "mouse" : "trackpad";
}

/** the canvas's view of the device: `mode` decides whether a plain wheel zooms (mouse) or pans (trackpad) */
export function useCanvasInput(): { setting: CanvasInputSetting; detected: CanvasInputMode; mode: CanvasInputMode } {
  arm();
  const setting = useInputLive((s) => s.setting);
  const detected = useInputLive((s) => s.detected);
  return { setting, detected, mode: effectiveInputMode(setting, detected) };
}
