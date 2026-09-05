/**
 * Settings → Canvas navigation (FP2-3): which input device the canvas assumes.
 * One setting, `kernel.canvasInput` (auto / mouse / trackpad), written through
 * `settings.set` — a command, so an agent can switch it too (I18). Registered
 * at module evaluation (imported by hostWiring), like Dock items.
 */
import { registerSettingsSection, listSettingsSections } from "../kernel/registry/settingsSections";
import { run } from "../commands/ui";
import { CANVAS_INPUT_KEY, CANVAS_INPUT_OPTIONS, useCanvasInput, type CanvasInputSetting } from "./canvasInput";

const LABELS: Record<CanvasInputSetting, [title: string, help: string]> = {
  auto: ["Detect automatically", "watches how you scroll: wheel notches mean a mouse, small two-finger swipes mean a trackpad"],
  mouse: ["Mouse", "the wheel zooms; drag with the middle or right button, or hold Space, to pan"],
  trackpad: ["Trackpad", "two-finger swipe pans, pinch zooms; Ctrl + wheel zooms too"],
};

export function CanvasNavigationSection() {
  const { setting, detected, mode } = useCanvasInput();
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
        Using now: <strong>{mode}</strong>
        {setting === "auto" ? ` (detected ${detected})` : ""}.
      </p>
    </div>
  );
}

if (!listSettingsSections().some((s) => s.id === "canvas-navigation")) {
  registerSettingsSection({ id: "canvas-navigation", title: "Canvas navigation", order: 36, component: CanvasNavigationSection });
}
