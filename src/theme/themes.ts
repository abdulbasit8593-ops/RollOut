/**
 * The built-in themes (Phase 7, P7.4, J12; FP2-1 palette). A theme is a TOKEN
 * MAP: `--token` → CSS value, applied to `:root` by the host. `DEFAULT_TOKENS`
 * is the exact `:root` block of styles.css (scripts/check-theme-tokens.mjs keeps
 * them byte-identical) and doubles as the fallback `cssToken()` uses when there
 * is no DOM (tests). The default is "Graphite": neutral blacks, whites and
 * greys with a WHITE accent — no blue cast, no orange (Excalidraw's dark look).
 * "Forest" is the green-black palette the app shipped with before FP2-1, kept
 * as a PARTIAL map: only the tokens whose value differs from Graphite, so an
 * unset token falls back to the stylesheet (the applier clears what the
 * previous theme set and the new one does not).
 */
import { registerTheme } from "../kernel/registry/themes";

export const DEFAULT_TOKENS: Record<string, string> = {
  // surfaces — Graphite: neutral blacks and greys, no colour cast
  "--bg": "#121212",
  "--bg-deep": "#0d0d0d",
  "--bg-sunken": "#161616",
  "--bg-well": "#181818",
  "--panel": "#1e1e1e",
  "--panel-2": "#232323",
  "--panel-3": "#2a2a2a",
  "--border": "#2e2e2e",
  "--border-2": "#333333",
  "--border-strong": "#454545",
  // text
  "--text": "#e6e6e6",
  "--text-bright": "#f5f5f5",
  "--text-soft": "#d6d6d6",
  "--text-soft-2": "#b8b8b8",
  "--text-dim": "#999999",
  "--text-muted": "#7a7a7a",
  "--text-faint": "#5c5c5c",
  "--white": "#fff",
  "--handle": "#e8e8e8",
  // the accent (white) and its tints; --text-on-accent is the ink on an accent FILL
  "--accent": "#e6e6e6",
  "--accent-lit": "#ffffff",
  "--accent-soft": "rgba(230, 230, 230, 0.16)",
  "--accent-12": "rgba(230, 230, 230, 0.12)",
  "--accent-07": "rgba(230, 230, 230, 0.07)",
  "--accent-05": "rgba(230, 230, 230, 0.05)",
  "--accent-55": "rgba(230, 230, 230, 0.55)",
  "--text-on-accent": "#121212",
  // identities
  "--video": "#5fd3c4",
  "--image": "#b39ddb",
  "--note": "#e6c86e",
  "--media": "#e0a070",
  "--blue": "#bdbdbd",
  "--pink": "#e59ac0",
  // states
  "--danger": "#e5636e",
  "--danger-soft": "#e56a6a",
  "--danger-2": "#ff7b72",
  "--danger-3": "#ff5f7a",
  "--salmon": "#ff8a80",
  "--ok": "#6fbf8a",
  "--warn": "#d8b45a",
  "--info": "#a8a8a8",
  // overlays
  "--overlay-72": "rgba(0, 0, 0, 0.72)",
  "--overlay-50": "rgba(0, 0, 0, 0.5)",
  // the canvas
  "--edge": "#6b6b6b",
  "--edge-default": "#5e5e5e",
  "--edge-dim": "#3a3a3a",
  "--edge-dim-lit": "#7a7a7a",
  "--grid-dot": "#262626",
  "--minimap-bg": "rgba(24, 24, 24, 0.92)",
  "--minimap-mask": "rgba(12, 12, 12, 0.75)",
  "--selection-outline": "rgba(255, 255, 255, 0.7)",
  "--timeline-shade": "rgba(12, 12, 12, 0.55)",
  "--wave": "#b0b0b0",
  "--wave-dim": "#3f3f3f",
  "--scrollbar": "#3f3f3f",
  "--scrollbar-hover": "#555555",
  "--slot": "#3a3a3a",
  "--badge-bg": "rgba(12, 12, 12, 0.75)",
  // shape
  "--radius-sm": "4px",
  "--radius-card": "3px",
  "--radius": "6px",
  "--radius-lg": "8px",
  "--radius-pill": "999px",
  "--shadow": "0 8px 28px rgba(0, 0, 0, 0.45)",
  // type — CutNote's type system: Inter for UI, Poppins for titles, a mono for logs
  "--font-ui": '"Inter", "Segoe UI", system-ui, sans-serif',
  "--font-head": '"Poppins", "Segoe UI", system-ui, sans-serif',
  "--font-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
  "--term-bg": "#000000",
  "--hud-bg": "rgba(0, 0, 0, 0.82)",
  "--hud-ok": "#7ee787",
  "--hud-warn": "#e3b341",
  // the node shell: port colours by resolved data type, the selection ring's gap, a card with no average colour
  "--port-default": "var(--text-muted)",
  "--port-active": "#4f8cff",
  "--port-image": "var(--port-active)",
  "--port-video": "var(--port-active)",
  "--port-media": "var(--port-active)",
  "--port-asset": "var(--port-active)",
  "--port-audio": "#7dd3a0",
  "--port-sound": "#7dd3a0",
  "--port-annotation": "var(--note)",
  "--port-transcript": "#d8b45a",
  "--port-sequence": "#c9a8ff",
  "--ring-gap": "3px",
  "--card-fallback": "#3a3a3a",
  // the cards: a lighter grey than the panels (the body, the header bar, the settings bar)
  "--card-bg": "#262626",
  "--card-head": "#2c2c2c",
  "--card-bar": "#202020",
};

/**
 * Forest: the green-tinted blacks and the dark-orange accent the app wore
 * before FP2-1 — every value here is the pre-FP2-1 default, and ONLY the tokens
 * that differ from Graphite are listed (a test refuses a repeated default).
 * The FP2-1 tokens (`--scrollbar-hover`, `--info`, `--slot`, `--text-on-accent`)
 * are not overridden: Graphite's neutral values suit this palette too, and its
 * dark ink on the orange accent reads better than the old white did.
 */
export const FOREST_TOKENS: Record<string, string> = {
  // surfaces — green-tinted blacks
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
  "--ok": "#58b17c",
  // the canvas — blue-grey edges and washes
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
};

export function registerBuiltInThemes(): void {
  registerTheme({ id: "default", name: "Graphite (default)", tokens: DEFAULT_TOKENS, pluginId: "core" });
  registerTheme({ id: "forest", name: "Forest (green-black)", tokens: FOREST_TOKENS, pluginId: "core" });
}
