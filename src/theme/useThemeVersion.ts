/** Re-render a component whenever a theme is applied (it reads tokens through cssToken at render). */
import { useSyncExternalStore } from "react";
import { activeTheme, subscribeThemes } from "../kernel/registry/themes";

export function useThemeVersion(): string | null {
  return useSyncExternalStore(subscribeThemes, activeTheme, activeTheme);
}
