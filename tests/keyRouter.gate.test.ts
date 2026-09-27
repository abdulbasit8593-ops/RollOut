/**
 * The key router's gate (characterization, over the raw sources): ONE key
 * owner per event means ONE file listens to keys — src/shortcuts/router.ts.
 * The listeners that are still their own owners are ALLOWLISTED, each with the
 * reason it is still here and the step that moves it onto a surface; the list
 * only shrinks (a row whose file no longer listens fails: delete the row). No
 * `onkeydown =` property, no React Flow useKeyPress, and
 * stopImmediatePropagation in a key path only in the router (plus the
 * allowlisted listeners, until they move). React Flow keeps no Space of its
 * own (panActivationKeyCode null). The router is installed at module load of
 * the app shell, BEFORE React mounts, so its capture listener runs first.
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const KEY_LISTENER = /addEventListener\(\s*["'](keydown|keyup|keypress)["']/;
const ROUTER = "/src/shortcuts/router.ts";

/** the listeners still their own key owners: file → why it is still here (and the step that moves it) */
const ALLOWLIST: Record<string, string> = {
  "/src/plugins/studio/timeline/TimelineEditor.tsx": "the Studio timeline / strip keymap (TIMELINE_KEYS) — its rows move onto studio.timeline / studio.strip with ctx.surfaces (L7a)",
  "/src/media/Fullscreen.tsx": "both fullscreen forms (the node viewer and the legacy src form) — become the 'fullscreen' modal (L7a)",
  "/src/plugins/library/ItemPreview.tsx": "the Library preview's Esc / Ctrl+C / transport / In-Out nudges — become the library.preview surface (L7a)",
  "/src/plugins/library/LibraryView.tsx": "the Library tab's type-anywhere search — becomes a tab:library binding (L7a)",
  "/src/ui/dialogs.tsx": "a dialog's Esc / Enter — becomes the dialog:<id> modal (L7a)",
  "/src/inspector/grade/HslTab.tsx": "Esc disarms the eyedropper — becomes a non-blocking modal (L7a)",
  "/src/navigator/NavigatorPanel.tsx": "'/' focuses the node search — becomes a tab:canvas binding with a focus handle (L7b)",
  "/src/canvas/ZoomToolOverlay.tsx": "Alt shows the zoom-out cursor — becomes useHeldModifier('alt') (L7b)",
  "/src/plugins/settings/ConsentOverlay.tsx": "Esc snoozes the consent screen — becomes the settings.consent modal (L7a)",
  "/src/canvas/useGestures.ts": "installZoomGuard's keydown half — the router's step C2 already prevents the zoom chords; the line goes (L7b)",
};

/** stopImmediatePropagation outside the router: the allowlisted key listeners above (until they move) */
const STOP_IMMEDIATE_OK = new Set(["/src/plugins/studio/timeline/TimelineEditor.tsx", "/src/media/Fullscreen.tsx", "/src/plugins/library/ItemPreview.tsx"]);

describe("one key owner per event", () => {
  it("only the router (and the allowlisted, shrinking rows) add keydown / keyup listeners", () => {
    const listeners = Object.keys(SOURCES).filter((f) => KEY_LISTENER.test(SOURCES[f]));
    expect(listeners).toContain(ROUTER);
    const rogue = listeners.filter((f) => f !== ROUTER && !(f in ALLOWLIST));
    expect(rogue, "a new key listener: bind the key on a surface (src/shortcuts/coreSurfaces.ts, or the plugin's surface) instead").toEqual([]);
    const stale = Object.keys(ALLOWLIST).filter((f) => !listeners.includes(f));
    expect(stale, "this file no longer listens to keys — delete its ALLOWLIST row").toEqual([]);
  });

  it("no onkeydown / onkeyup properties, no React Flow useKeyPress", () => {
    for (const [f, src] of Object.entries(SOURCES)) {
      expect(src, f).not.toMatch(/\.onkey(down|up|press)\s*=/);
      expect(src, f).not.toMatch(/import\s*\{[^}]*\buseKeyPress\b[^}]*\}\s*from\s*["']@xyflow\/react["']/);
    }
  });

  it("stopImmediatePropagation lives in the router (and in the allowlisted listeners until they move)", () => {
    const users = Object.keys(SOURCES).filter((f) => SOURCES[f].includes("stopImmediatePropagation"));
    expect(users.filter((f) => f !== ROUTER && !STOP_IMMEDIATE_OK.has(f))).toEqual([]);
    for (const f of STOP_IMMEDIATE_OK) expect(users, `${f} no longer stops keys — delete it from STOP_IMMEDIATE_OK`).toContain(f);
  });

  it("the router installs every key listener it needs, in capture AND bubble, plus keyup / blur / visibility / pointerdown / focusin", () => {
    const r = SOURCES[ROUTER];
    expect(r).toContain('window.addEventListener("keydown", down, true)');
    expect(r).toContain('window.addEventListener("keydown", bubble)');
    expect(r).toContain('window.addEventListener("keyup", up, true)');
    expect(r).toContain('window.addEventListener("blur", blur)');
    expect(r).toContain('document.addEventListener("visibilitychange", visibility)');
    expect(r).toContain('window.addEventListener("pointerdown", pointer, true)');
    expect(r).toContain('window.addEventListener("focusin", pointer, true)');
  });

  it("the app shell installs the router at module load (before React mounts, so its capture listener runs first) and marks the canvas surface", () => {
    const shell = SOURCES["/src/BrollCanvasApp.tsx"];
    const install = shell.indexOf("installKeyRouter();");
    expect(install).toBeGreaterThan(-1);
    expect(install).toBeLessThan(shell.indexOf("export default function BrollCanvasApp"));
    expect(shell.indexOf("armCoreSurfaces();")).toBeLessThan(install);
    expect(shell).toContain('<div className="canvas-stage-main" data-surface="canvas">');
    expect(shell).not.toContain("useShortcuts");
  });

  it("useShortcuts.ts is gone; React Flow has no Space of its own; the Settings recorder owns every key", () => {
    expect(Object.keys(SOURCES)).not.toContain("/src/shortcuts/useShortcuts.ts");
    expect(SOURCES["/src/canvas/flowProps.ts"]).toContain("panActivationKeyCode: null");
    expect(SOURCES["/src/shortcuts/settingsSection.tsx"]).toContain('data-keys="all"');
  });

  it("the Studio's strip and timeline roots are key surfaces (Ctrl+Z after a strip click undoes the strip)", () => {
    expect(SOURCES["/src/plugins/studio/CanvasTimelinePanel.tsx"].match(/data-surface="studio\.strip"/g)?.length).toBe(2); // open and collapsed
    expect(SOURCES["/src/plugins/studio/StudioView.tsx"]).toContain('data-surface="studio.timeline"');
    expect(SOURCES["/src/plugins/studio/index.ts"]).toContain("armTimelineSurfaces(tab.id)");
  });
});
