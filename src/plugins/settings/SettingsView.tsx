/**
 * The Settings tab (a core plugin since Phase 7): nothing but the registered
 * settings SECTIONS, in order. The Documents extras, the shortcut editor and
 * the library hygiene register themselves from their slices through the
 * kernel service; the Plugins card and the Danger zone come from this plugin.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import { listSettingsSections, subscribeSettingsSections } from "../../kernel/registry/settingsSections";

export function SettingsView() {
  const sections = useSyncExternalStore(subscribeSettingsSections, listSettingsSections, listSettingsSections);
  return (
    <div className="settings-view">
      {sections.map((s) => {
        const Comp = typeof s.component === "function" ? (s.component as ComponentType) : null;
        return Comp ? <Comp key={s.id} /> : null;
      })}
    </div>
  );
}
