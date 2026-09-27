/**
 * Settings → Interface (2026-09-20): the interface scale — how large the
 * whole app is drawn (a 4K screen wants 150 % or more). One radio row,
 * committed through `settings.set` (kernel.uiScale); `uiScale.ts` applies it.
 * Below it, the Inspector's playback (kernel.inspectorPlayback: play / still,
 * src/media/inspectorPlayback.ts), also through `settings.set`.
 */
import { registerSettingsSection, listSettingsSections } from "../kernel/registry/settingsSections";
import { run } from "../commands/ui";
import { UI_SCALES, UI_SCALE_KEY, useUiScale } from "./uiScale";
import { INSPECTOR_PLAYBACK_KEY, INSPECTOR_PLAYBACK_OPTIONS, useInspectorPlayback, type InspectorPlayback } from "../media/inspectorPlayback";

const PLAYBACK_LABELS: Record<InspectorPlayback, [title: string, help: string]> = {
  play: ["Play (default)", "selecting a video plays it in the Inspector and loops it inside its trim"],
  still: ["Still", "the poster shows until you click the preview"],
};

function InterfaceSection() {
  const pct = useUiScale((s) => s.pct);
  return (
    <div className="nav-settings">
      <h4 className="nav-settings-sub">Interface scale</h4>
      <div className="nav-setting-row nav-speed">
        <strong>Size</strong>
        {UI_SCALES.map((s) => (
          <label className="adjust-enable" key={s}>
            <input type="radio" name="ui-scale" checked={String(pct) === s} onChange={() => void run("settings.set", { pluginId: "kernel", key: UI_SCALE_KEY, value: s })} />
            <span>{s} %</span>
          </label>
        ))}
      </div>
      <p className="set-help">
        Everything — text, icons, panels, the Terminal, the debug HUD — is drawn this much larger. On a 4K screen pick <strong>150 %</strong> or more. The canvas's own zoom is untouched. It applies at once and is remembered.
      </p>
      <InspectorPlaybackRow />
    </div>
  );
}

function InspectorPlaybackRow() {
  const mode = useInspectorPlayback();
  return (
    <>
      <h4 className="nav-settings-sub">Inspector playback</h4>
      {INSPECTOR_PLAYBACK_OPTIONS.map((opt) => (
        <label className="adjust-enable nav-setting-row" key={opt}>
          <input type="radio" name="inspector-playback" checked={mode === opt} onChange={() => void run("settings.set", { pluginId: "kernel", key: INSPECTOR_PLAYBACK_KEY, value: opt })} />
          <span>
            <strong>{PLAYBACK_LABELS[opt][0]}</strong> <em className="dock-setting-meta">— {PLAYBACK_LABELS[opt][1]}</em>
          </span>
        </label>
      ))}
      <p className="set-help">Playback pauses while the window is hidden and resumes when it shows again. A sound card always waits for its play button.</p>
    </>
  );
}

if (!listSettingsSections().some((s) => s.id === "interface")) {
  registerSettingsSection({ id: "interface", title: "Interface", order: 34, component: InterfaceSection });
}
