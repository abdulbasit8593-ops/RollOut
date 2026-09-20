/**
 * The interface scale (2026-09-20): `kernel.uiScale` — a percentage the whole
 * interface is drawn at (100 = as designed; 150 for a 4K screen). In the
 * Tauri app it is the WebView's own zoom (`Webview.setZoom`, the same thing
 * Ctrl + plus does in a browser — text, icons and the canvas all scale, the
 * canvas's own zoom stays what it was); in a plain browser the root element's
 * CSS zoom. The zoom guard (`installZoomGuard`) still keeps the user's wheel
 * and keys from zooming the page — the setting is the one door.
 */
import { create } from "zustand";
import { on } from "../kernel/events/hub";
import { settingsService } from "../kernel/services/settings";
import { isTauri } from "../platform/platform";
import { term } from "../plugins/terminal/store";

export const UI_SCALE_KEY = "uiScale";
export const UI_SCALES = ["100", "125", "150", "175", "200"] as const;
export type UiScale = (typeof UI_SCALES)[number];

export const useUiScale = create<{ pct: number }>(() => ({ pct: 100 }));

/** the stored percentage, clamped to something usable (pure) */
export function scaleOf(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(300, Math.max(50, Math.round(n)));
}

let applied = -1;
export async function applyUiScale(pct: number): Promise<void> {
  const p = scaleOf(pct);
  useUiScale.setState({ pct: p });
  if (applied === p) return;
  applied = p;
  const factor = p / 100;
  if (isTauri) {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(factor);
      return;
    } catch (e) {
      term.warn("settings", `could not scale the interface through the WebView (${e instanceof Error ? e.message : String(e)}) — falling back to CSS zoom`);
    }
  }
  if (typeof document !== "undefined") document.documentElement.style.zoom = factor === 1 ? "" : String(factor);
}

function stored(): number {
  return scaleOf(settingsService.get("kernel", UI_SCALE_KEY));
}

/** apply the stored scale now and follow the setting; returns the disposer */
export function armUiScale(): () => void {
  void applyUiScale(stored());
  return on("settings.changed", (e) => {
    const p = e.payload as { pluginId?: string; key?: string } | undefined;
    if (p?.pluginId === "kernel" && p.key === UI_SCALE_KEY) void applyUiScale(stored());
  });
}
