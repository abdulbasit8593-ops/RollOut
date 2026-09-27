/**
 * The interface scale (2026-09-20): `kernel.uiScale` — a percentage the whole
 * interface is drawn at (100 = as designed; 150 for a 4K screen). In the
 * Tauri app it is the WebView's own zoom (`Webview.setZoom`, the same thing
 * Ctrl + plus does in a browser — text, icons and the canvas all scale, the
 * canvas's own zoom stays what it was); in a plain browser the root element's
 * CSS zoom. The zoom guard (`installZoomGuard`, the wheel) and the key
 * router's step C2 (Ctrl + = + - _ 0) still keep the user from zooming the
 * page — the setting is the one door.
 */
import { create } from "zustand";
import { on } from "../kernel/events/hub";
import { settingsService } from "../kernel/services/settings";
import { isTauri } from "../platform/platform";
import { term } from "../plugins/terminal/store";
import type { UiScaleInfo } from "../media/tiers";

export const UI_SCALE_KEY = "uiScale";
export const UI_SCALES = ["100", "125", "150", "175", "200"] as const;
export type UiScale = (typeof UI_SCALES)[number];

/**
 * How the scale is applied — the picture tiers need it to count device
 * pixels: "webview" = the WebView's own zoom (already inside
 * devicePixelRatio), "css" = the root element's CSS zoom (NOT inside it),
 * "none" = 100 %.
 */
export type UiScaleMode = UiScaleInfo["mode"];

export const useUiScale = create<UiScaleInfo>(() => ({ pct: 100, mode: "none" }));

/** the scale now and how it is applied (pixelScale in src/media/tiers.ts reads it) */
export function uiScaleInfo(): UiScaleInfo {
  return useUiScale.getState();
}

/** the stored percentage, clamped to something usable (pure) */
export function scaleOf(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.min(300, Math.max(50, Math.round(n)));
}

let applied = -1;
export async function applyUiScale(pct: number): Promise<void> {
  const p = scaleOf(pct);
  useUiScale.setState({ pct: p }); // the Settings control shows the choice at once; the mode follows once it is applied
  if (applied === p) return;
  applied = p;
  const factor = p / 100;
  if (isTauri) {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(factor);
      useUiScale.setState({ pct: p, mode: p === 100 ? "none" : "webview" });
      return;
    } catch (e) {
      term.warn("settings", `could not scale the interface through the WebView (${e instanceof Error ? e.message : String(e)}) — falling back to CSS zoom`);
    }
  }
  if (typeof document !== "undefined") document.documentElement.style.zoom = factor === 1 ? "" : String(factor);
  useUiScale.setState({ pct: p, mode: p === 100 ? "none" : "css" });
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
