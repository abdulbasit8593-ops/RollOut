/**
 * Read a theme token from JS (Phase 7, P7.4). Canvas-2D fills, React Flow
 * props and SVG strokes cannot say `var(--x)`, so they ask here: the live
 * value from `:root` (getComputedStyle), cached until the theme changes; the
 * DEFAULT map when there is no DOM (tests).
 */
import { on } from "../kernel/events/hub";
import { activeTheme, getTheme, subscribeThemes } from "../kernel/registry/themes";
import { DEFAULT_TOKENS } from "./themes";

const cache = new Map<string, string>();

export function cssToken(name: string): string {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  let v = "";
  if (typeof document !== "undefined" && typeof getComputedStyle === "function") {
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch {
      v = "";
    }
  }
  if (!v) {
    const active = activeTheme();
    v = (active ? getTheme(active)?.tokens[name] : undefined) ?? DEFAULT_TOKENS[name] ?? "";
  }
  cache.set(name, v);
  return v;
}

/** Tests / wiring: forget every cached value (a theme was applied). */
export function clearTokenCache(): void {
  cache.clear();
}

on("theme.changed", clearTokenCache);
subscribeThemes(clearTokenCache);
