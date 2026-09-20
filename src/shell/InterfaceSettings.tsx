/**
 * Settings → Interface (2026-09-20): the interface scale — how large the
 * whole app is drawn (a 4K screen wants 150 % or more). One radio row,
 * committed through `settings.set` (kernel.uiScale); `uiScale.ts` applies it.
 */
import { registerSettingsSection, listSettingsSections } from "../kernel/registry/settingsSections";
import { run } from "../commands/ui";
import { UI_SCALES, UI_SCALE_KEY, useUiScale } from "./uiScale";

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
    </div>
  );
}

if (!listSettingsSections().some((s) => s.id === "interface")) {
  registerSettingsSection({ id: "interface", title: "Interface", order: 34, component: InterfaceSection });
}
