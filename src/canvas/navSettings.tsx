/**
 * Settings → Canvas navigation (FP2-3): which input device the canvas assumes.
 * One setting, `kernel.canvasInput` (auto / mouse / trackpad), written through
 * `settings.set` — a command, so an agent can switch it too (I18). Registered
 * at module evaluation (imported by hostWiring), like Dock items.
 */
import { registerSettingsSection, listSettingsSections } from "../kernel/registry/settingsSections";
import { run } from "../commands/ui";
import { CANVAS_INPUT_KEY, CANVAS_INPUT_OPTIONS, useCanvasInput, type CanvasInputSetting } from "./canvasInput";
import { SMOOTH_ZOOM_KEY, ZOOM_SPEEDS, ZOOM_SPEED_KEY, type ZoomSpeed } from "./gestures";
import { useGestureDiag, useGestureSettings } from "./useGestures";

const LABELS: Record<CanvasInputSetting, [title: string, help: string]> = {
  auto: ["Figma's controls (default)", "scrolling pans, Ctrl + scroll and a pinch zoom — on a mouse and a trackpad alike"],
  mouse: ["Mouse wheel zooms", "the plain wheel zooms; Shift + wheel pans sideways; drag with the middle or right button, or hold Space, to pan"],
  trackpad: ["Trackpad", "the same as the default: two-finger swipe pans, pinch zooms, Ctrl + wheel zooms too"],
};

const SPEED_LABELS: Record<ZoomSpeed, string> = { slow: "Slow", normal: "Normal", fast: "Fast" };

export function CanvasNavigationSection() {
  const { setting, detected } = useCanvasInput();
  return (
    <div className="nav-settings">
      <p className="set-help">How the canvas reads your scrolling. The choice applies at once — no restart.</p>
      {CANVAS_INPUT_OPTIONS.map((opt) => (
        <label className="adjust-enable nav-setting-row" key={opt}>
          <input type="radio" name="canvas-input" checked={setting === opt} onChange={() => void run("settings.set", { pluginId: "kernel", key: CANVAS_INPUT_KEY, value: opt })} />
          <span>
            <strong>{LABELS[opt][0]}</strong> <em className="dock-setting-meta">— {LABELS[opt][1]}</em>
          </span>
        </label>
      ))}
      <p className="set-help">
        Scrolling <strong>{setting === "mouse" ? "zooms" : "pans"}</strong>
        {setting === "auto" ? ` (the wheel events look like a ${detected} — a label only; the guess never changes what scrolling does)` : ""}.
      </p>
      <GestureFeel />
    </div>
  );
}

/** 2026-09-16: the feel of the zoom (kernel.smoothZoom, kernel.zoomSpeed) and what the last gesture looked like */
function GestureFeel() {
  const { smooth, speed } = useGestureSettings();
  const diag = useGestureDiag();
  return (
    <>
      <h4 className="nav-settings-sub">Feel</h4>
      <label className="adjust-enable nav-setting-row">
        <input type="checkbox" checked={smooth} onChange={(e) => void run("settings.set", { pluginId: "kernel", key: SMOOTH_ZOOM_KEY, value: e.target.checked })} />
        <span>
          <strong>Smooth zoom</strong> <em className="dock-setting-meta">— eases every zoom over ~200 ms, timed by the clock (the same curve on a slow or a fast computer); off = each step lands at once</em>
        </span>
      </label>
      <div className="nav-setting-row nav-speed">
        <strong>Zoom speed</strong>
        {ZOOM_SPEEDS.map((s) => (
          <label className="adjust-enable" key={s}>
            <input type="radio" name="zoom-speed" checked={speed === s} onChange={() => void run("settings.set", { pluginId: "kernel", key: ZOOM_SPEED_KEY, value: s })} />
            <span>{SPEED_LABELS[s]}</span>
          </label>
        ))}
      </div>
      <p className="set-help">
        Last gesture the canvas saw: <code className="nav-diag">{diag.last}</code>
        {diag.events > 0 ? ` · ${diag.events} events` : ""}. If a pinch never shows up here, the system did not deliver it — tell us the laptop.
      </p>
      <p className="set-help">
        <strong>Windows touchpads</strong>: two-finger panning locks to one axis and a flick keeps going for a moment — that is Windows itself (its DirectManipulation
        rails, the same in Chrome, Edge and the Figma app). The canvas only ever receives one-axis events. To pan freely, drag with the middle button or hold Space.
      </p>
    </>
  );
}

if (!listSettingsSections().some((s) => s.id === "canvas-navigation")) {
  registerSettingsSection({ id: "canvas-navigation", title: "Canvas navigation", order: 36, component: CanvasNavigationSection });
}
