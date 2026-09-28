/**
 * Canvas gestures — the DOM half (2026-09-16). ONE wheel listener owns every
 * scroll / pinch over the canvas (capture phase on the `.react-flow` element,
 * so React Flow's own d3-zoom wheel handling never runs: `zoomOnScroll` and
 * `panOnScroll` are OFF in FlowCanvas; `zoomOnPinch` stays on for touch
 * screens, which d3 handles through touch events, not wheels). WebKit's
 * `gesturechange` (a pinch in Tauri on macOS) feeds the same smoother.
 *
 * Per frame the smoother's viewport goes to React Flow with `setViewport`;
 * the app's `interacting` flag (cards draw at low detail) is held for the
 * whole gesture and released 160 ms after the last event, and the viewport is
 * written to the canvas store ONCE at the end (a background value, never a
 * snapshot). FlowCanvas skips its onMoveStart / onMoveEnd bookkeeping while
 * `isGestureActive()` — setViewport fires those per call.
 *
 * `installZoomGuard()` (the app shell, once) keeps the WebView from zooming
 * the UI with the wheel: Ctrl / Cmd + wheel anywhere else is prevented (the
 * keyboard half, Ctrl + = + - _ 0, is the key router's step C2 — it prevents
 * the chord and still routes it to a zoom), because `zoomHotkeysEnabled` is
 * ON in tauri.conf.json — on Windows that is
 * what lets a touchpad pinch reach the page at all (WebView2 swallows the
 * gesture when its pinch zoom is disabled).
 */
import { useEffect } from "react";
import { create } from "zustand";
import { getRf } from "./rfInstance";
import { wheelMode } from "./canvasInput";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { settingsService } from "../kernel/services/settings";
import { on } from "../kernel/events/hub";
import { viewportMoveEnded, viewportMoveStarted } from "./shell/lod";
import { MAX_ZOOM, MIN_ZOOM, SMOOTH_ZOOM_KEY, ViewportSmoother, ZOOM_SPEED_KEY, describeIntent, parseZoomSpeed, wheelIntent, type ZoomSpeed } from "./gestures";

/* ------------------------------------------------------------ settings + diagnostics, live */

interface GestureSettings {
  smooth: boolean;
  speed: ZoomSpeed;
}

function readGestureSettings(): GestureSettings {
  try {
    return { smooth: settingsService.get<boolean>("kernel", SMOOTH_ZOOM_KEY) !== false, speed: parseZoomSpeed(settingsService.get<string>("kernel", ZOOM_SPEED_KEY)) };
  } catch {
    return { smooth: true, speed: "normal" };
  }
}

export const useGestureSettings = create<GestureSettings>(() => ({ smooth: true, speed: "normal" }));

/** what the last wheel / pinch looked like — Settings → Canvas navigation shows it */
export const useGestureDiag = create<{ last: string; events: number }>(() => ({ last: "nothing yet — scroll or pinch over the canvas", events: 0 }));

let settingsArmed = false;
function armSettings(): void {
  if (settingsArmed) return;
  settingsArmed = true;
  useGestureSettings.setState(readGestureSettings());
  on("settings.changed", (e) => {
    const p = e.payload as { pluginId?: string; key?: string } | undefined;
    if (p?.pluginId === "kernel" && (p.key === SMOOTH_ZOOM_KEY || p.key === ZOOM_SPEED_KEY)) useGestureSettings.setState(readGestureSettings());
  });
}

/* ------------------------------------------------------------ the gesture engine */

let active = false;
/** true while a wheel / pinch gesture owns the viewport */
export function isGestureActive(): boolean {
  return active;
}

let lastWheel = 0;
/**
 * When the canvas last took a wheel / pinch (performance.now ms; 0 = never).
 * The hover intent needs a REAL pointer move after it — a card sliding under
 * a still pointer during a scroll is not a hover.
 */
export function lastWheelAt(): number {
  return lastWheel;
}
const noteWheel = (): void => {
  lastWheel = typeof performance !== "undefined" ? performance.now() : Date.now();
};

const END_AFTER_MS = 160;
const DIAG_EVERY_MS = 120;

interface WebKitGestureEvent extends Event {
  scale: number;
  clientX: number;
  clientY: number;
}

/** attach the gesture engine to React Flow's DOM node (the hook FlowCanvas calls) */
export function useCanvasGestures(rfStore: { getState: () => { domNode: HTMLDivElement | null } }): void {
  useEffect(() => {
    armSettings();
    const el = rfStore.getState().domNode;
    if (!el) return;
    let smoother: ViewportSmoother | null = null;
    let raf = 0;
    let last = 0;
    let endTimer: ReturnType<typeof setTimeout> | null = null;
    let diagAt = 0;
    let diagEvents = 0;
    let gestureScale = 1;

    const begin = (): ViewportSmoother | null => {
      const rf = getRf();
      if (!rf) return null;
      if (!active) {
        active = true;
        smoother = new ViewportSmoother(rf.getViewport(), MIN_ZOOM, MAX_ZOOM);
        useApp.getState().setInteracting(true);
        viewportMoveStarted(); // the viewport is one compositor layer until the gesture settles (shell/movingHint.ts)
      } else if (smoother && !raf && smoother.settled()) {
        smoother.reset(rf.getViewport()); // idle between events: a drag may have moved the view meanwhile
      }
      if (endTimer) clearTimeout(endTimer);
      endTimer = setTimeout(finish, END_AFTER_MS);
      return smoother;
    };

    const finish = (): void => {
      endTimer = null;
      if (smoother && !smoother.settled()) {
        endTimer = setTimeout(finish, END_AFTER_MS); // the ease is still running — wait for it
        return;
      }
      active = false;
      if (smoother) canvasStore.getState().setViewport(smoother.viewport); // once, at the end
      useApp.getState().setInteracting(false);
      viewportMoveEnded();
    };

    const frame = (now: number): void => {
      raf = 0;
      if (!smoother) return;
      const dt = last ? now - last : 16;
      last = now;
      const vp = smoother.step(dt, useGestureSettings.getState().smooth);
      void getRf()?.setViewport(vp);
      if (!smoother.settled()) raf = requestAnimationFrame(frame);
      else last = 0;
    };
    const tick = (): void => {
      if (!raf) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };

    const note = (text: string): void => {
      diagEvents++;
      const now = performance.now();
      if (now - diagAt < DIAG_EVERY_MS) return;
      diagAt = now;
      useGestureDiag.setState({ last: text, events: diagEvents });
    };

    const onWheel = (e: WheelEvent): void => {
      const t = e.target as Element | null;
      if (t?.closest?.(".react-flow__minimap, .react-flow__controls")) return; // d3 owns the minimap's own zoom
      const zooming = e.ctrlKey || e.metaKey;
      // scrollable content keeps its scroll: a floating picker always; a NODE's box only while that node is selected (2026-09-18: a two-finger
      // pan that crossed a generator's prompt used to stop dead as the prompt scrolled instead) — a pinch over it still zooms the canvas
      const nw = zooming ? null : t?.closest?.(".nowheel");
      if (nw) {
        const node = nw.closest(".react-flow__node");
        if (!node || node.classList.contains("selected")) return;
      }
      e.preventDefault();
      e.stopPropagation();
      noteWheel();
      const mode = wheelMode(); // the SETTING decides (auto = pans); the device guess only labels the Settings card
      const intent = wheelIntent(e, mode, useGestureSettings.getState().speed);
      note(describeIntent(intent, e, mode));
      if (!intent) return;
      const s = begin();
      if (!s) return;
      if (intent.kind === "zoom") {
        const r = el.getBoundingClientRect();
        s.zoomBy(intent.factor, { x: e.clientX - r.left, y: e.clientY - r.top });
      } else s.panBy(intent.dx, intent.dy);
      tick();
    };

    // WebKit (Tauri on macOS) reports a trackpad pinch as gesture events with a cumulative scale
    const onGestureStart = (e: Event): void => {
      e.preventDefault();
      gestureScale = 1;
    };
    const onGestureChange = (e: Event): void => {
      e.preventDefault();
      noteWheel();
      const g = e as WebKitGestureEvent;
      const factor = g.scale / gestureScale;
      gestureScale = g.scale;
      note(`pinch ×${factor.toFixed(3)} (WebKit gesture, scale ${g.scale.toFixed(2)})`);
      const s = begin();
      if (!s) return;
      const r = el.getBoundingClientRect();
      s.zoomBy(factor, { x: g.clientX - r.left, y: g.clientY - r.top });
      tick();
    };

    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel, { capture: true });
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      if (raf) cancelAnimationFrame(raf);
      if (endTimer) clearTimeout(endTimer);
      active = false;
    };
  }, [rfStore]);
}

/* ------------------------------------------------------------ the app-wide guard */

let guardInstalled = false;

/** the UI never zooms: Ctrl / Cmd + wheel outside the canvas is the app's, not the WebView's (Ctrl + / − / 0: the key router's C2) */
export function installZoomGuard(): void {
  if (guardInstalled || typeof window === "undefined") return;
  guardInstalled = true;
  window.addEventListener("wheel", (e) => void ((e.ctrlKey || e.metaKey) && !e.defaultPrevented && e.preventDefault()), { passive: false });
}
