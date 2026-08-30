/** Settings → Theme: pick one of the registered themes (built-in or from a plugin); theme.set applies and remembers it. */
import { useSyncExternalStore } from "react";
import { activeTheme, listThemes, subscribeThemes } from "../../kernel/registry/themes";
import { run } from "../../commands/ui";

export function ThemePicker() {
  const themes = useSyncExternalStore(subscribeThemes, listThemes, listThemes);
  const active = useSyncExternalStore(subscribeThemes, activeTheme, activeTheme);
  return (
    <div className="set-block">
      <div className="set-title">Theme</div>
      <div className="lib-note">A theme is a token map: colours, radii, shadows and fonts. Plugins can contribute one; type sizes never change.</div>
      <div className="set-row">
        <select className="meta-input" value={active ?? "default"} onChange={(e) => void run("theme.set", { id: e.target.value })}>
          {themes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.pluginId !== "core" ? ` (${t.pluginId})` : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
