/**
 * The built-in themes (Phase 7, P7.4, J12). A theme is a TOKEN MAP: `--token`
 * → CSS value, applied to `:root` by the host. `DEFAULT_TOKENS` is the exact
 * `:root` block of styles.css (a test keeps them identical) and doubles as the
 * fallback `cssToken()` uses when there is no DOM (tests). "Slate" is the proof
 * theme: a cool-grey palette with a blue accent — a recolour of the whole app
 * with ZERO source edits, only this map.
 */
import { registerTheme } from "../kernel/registry/themes";

export const DEFAULT_TOKENS: Record<string, string> = {
  // surfaces — the app's black is green-tinted
  "--bg": "#0a100d",
  "--bg-deep": "#070b09",
  "--bg-sunken": "#0c120f",
  "--bg-well": "#0d1410",
  "--panel": "#121a15",
  "--panel-2": "#18211b",
  "--panel-3": "#1b2620",
  "--border": "#24312a",
  "--border-2": "#25332b",
  "--border-strong": "#35463c",
  // text
  "--text": "#e8eee9",
  "--text-bright": "#f0f5f0",
  "--text-soft": "#d6ded7",
  "--text-soft-2": "#c4cec6",
  "--text-dim": "#9aa79d",
  "--text-muted": "#7d877f",
  "--text-faint": "#6f7d72",
  "--white": "#fff",
  "--handle": "#e8e8ee",
  // the accent (dark orange) and its tints
  "--accent": "#e8762c",
  "--accent-lit": "#ff9a52",
  "--accent-soft": "rgba(232, 118, 44, 0.16)",
  "--accent-12": "rgba(232, 118, 44, 0.12)",
  "--accent-07": "rgba(232, 118, 44, 0.07)",
  "--accent-05": "rgba(232, 118, 44, 0.05)",
  "--accent-55": "rgba(232, 118, 44, 0.55)",
  // identities
  "--video": "#2dd4bf",
  "--image": "#a78bfa",
  "--note": "#f2c14e",
  "--media": "#ff8a3c",
  "--blue": "#4d80ff",
  "--pink": "#f472b6",
  // states
  "--danger": "#e5636e",
  "--danger-soft": "#e56a6a",
  "--danger-2": "#ff7b72",
  "--danger-3": "#ff5f7a",
  "--salmon": "#ff8a80",
  "--ok": "#58b17c",
  "--warn": "#d8b45a",
  // overlays
  "--overlay-72": "rgba(0, 0, 0, 0.72)",
  "--overlay-50": "rgba(0, 0, 0, 0.5)",
  // the canvas
  "--edge": "#5b6784",
  "--edge-default": "#55607e",
  "--edge-dim": "#363b49",
  "--edge-dim-lit": "#5a6580",
  "--grid-dot": "#26262e",
  "--minimap-bg": "rgba(23, 23, 29, 0.92)",
  "--minimap-mask": "rgba(10, 10, 14, 0.75)",
  "--selection-outline": "rgba(124, 150, 255, 0.85)",
  "--timeline-shade": "rgba(10, 10, 14, 0.55)",
  "--wave": "#8e9bc4",
  "--wave-dim": "#3a3f4e",
  "--scrollbar": "#3a3f4e",
  "--badge-bg": "rgba(10, 10, 14, 0.75)",
  // shape
  "--radius-sm": "6px",
  "--radius": "10px",
  "--radius-lg": "14px",
  "--radius-pill": "999px",
  "--shadow": "0 8px 28px rgba(0, 0, 0, 0.45)",
  // type — CutNote's type system: Inter for UI, Poppins for titles, a mono for logs
  "--font-ui": '"Inter", "Segoe UI", system-ui, sans-serif',
  "--font-head": '"Poppins", "Segoe UI", system-ui, sans-serif',
  "--font-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
};

/** Slate: cool greys, a blue accent. Identities (video/image/note/media) stay. */
export const SLATE_TOKENS: Record<string, string> = {
  "--bg": "#0b0e14",
  "--bg-deep": "#07090d",
  "--bg-sunken": "#0d1118",
  "--bg-well": "#0f131b",
  "--panel": "#121620",
  "--panel-2": "#171c28",
  "--panel-3": "#1b2130",
  "--border": "#242b3a",
  "--border-2": "#26304a",
  "--border-strong": "#354158",
  "--text": "#e6e9f0",
  "--text-bright": "#f3f5fa",
  "--text-soft": "#d5dae6",
  "--text-soft-2": "#c1c8d8",
  "--text-dim": "#9aa3b5",
  "--text-muted": "#7c8598",
  "--text-faint": "#6b7488",
  "--accent": "#6c8cff",
  "--accent-lit": "#8fa8ff",
  "--accent-soft": "rgba(108, 140, 255, 0.16)",
  "--accent-12": "rgba(108, 140, 255, 0.12)",
  "--accent-07": "rgba(108, 140, 255, 0.07)",
  "--accent-05": "rgba(108, 140, 255, 0.05)",
  "--accent-55": "rgba(108, 140, 255, 0.55)",
  "--grid-dot": "#1e2430",
  "--minimap-bg": "rgba(18, 22, 32, 0.92)",
  "--minimap-mask": "rgba(8, 10, 16, 0.75)",
  "--selection-outline": "rgba(255, 170, 90, 0.85)",
};

export function registerBuiltInThemes(): void {
  registerTheme({ id: "default", name: "Default (green-black)", tokens: DEFAULT_TOKENS, pluginId: "core" });
  registerTheme({ id: "slate", name: "Slate (cool grey)", tokens: SLATE_TOKENS, pluginId: "core" });
}
