/**
 * The key router's gate (characterization, over the raw sources): ONE key
 * owner per event means ONE file listens to keys — src/shortcuts/router.ts.
 * The listeners that are still their own owners are ALLOWLISTED, each with the
 * reason it is still here and the step that moves it onto a surface; the list
 * only shrinks (a row whose file no longer listens fails: delete the row). No
 * `onkeydown =` property, no React Flow useKeyPress, and
 * stopImmediatePropagation only in the router. The modals (the palette, the
 * cheatsheet, dialogs, both fullscreen forms, consent, the eyedropper, the
 * append box, the prompt picker) push key tables instead of listening, and the
 * Studio / Library tables are plugin surfaces. React Flow keeps no Space of its
 * own (panActivationKeyCode null). The router is installed at module load of
 * the app shell, BEFORE React mounts, so its capture listener runs first.
 */
import { describe, expect, it } from "vitest";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const KEY_LISTENER = /addEventListener\(\s*["'](keydown|keyup|keypress)["']/;
const ROUTER = "/src/shortcuts/router.ts";

/** the listeners still their own key owners: file → why it is still here (and the step that moves it) */
const ALLOWLIST: Record<string, string> = {
  "/src/navigator/NavigatorPanel.tsx": "'/' focuses the node search — becomes a tab:canvas binding with a focus handle (L7b)",
  "/src/canvas/ZoomToolOverlay.tsx": "Alt shows the zoom-out cursor — becomes useHeldModifier('alt') (L7b)",
  "/src/canvas/useGestures.ts": "installZoomGuard's keydown half — the router's step C2 already prevents the zoom chords; the line goes (L7b)",
};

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

  it("stopImmediatePropagation lives in the router only (K2: no surface stops another surface's key)", () => {
    const users = Object.keys(SOURCES).filter((f) => SOURCES[f].includes("stopImmediatePropagation"));
    expect(users).toEqual([ROUTER]);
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
    expect(SOURCES["/src/plugins/studio/index.ts"]).toContain("armTimelineSurfaces(ctx.surfaces, tab.id, CANVAS_TAB)");
  });

  it("the plugins' key tables ride ctx.surfaces (namespaced, disposed with the plugin); the core no longer carries the strip's Ctrl+R", () => {
    expect(SOURCES["/src/plugins/library/index.ts"]).toContain("armLibraryKeys(ctx.surfaces, tab.id, typeIntoSearch)");
    expect(SOURCES["/src/plugins/prompts/index.ts"]).toContain("armPickerModal(ctx.surfaces)");
    expect(SOURCES["/src/plugins/library/ItemPreview.tsx"]).toContain('data-surface="library.preview"');
    expect(SOURCES["/src/plugins/library/ItemPreview.tsx"]).toContain("surfaces.activate(PREVIEW_SURFACE)");
    expect(SOURCES["/src/shortcuts/coreSurfaces.ts"]).not.toContain("studio.");
    expect(SOURCES["/src/shortcuts/coreSurfaces.ts"]).not.toContain("closeOverlay");
    for (const f of ["/src/plugins/studio/timeline/surfaces.ts", "/src/plugins/library/keys.ts"]) expect(SOURCES[f], f).not.toMatch(/import \{[^}]*registerSurface/);
  });

  it("every modal pushes a key table (useModal / ctx.surfaces.pushModal) instead of listening", () => {
    const modal: Record<string, string> = {
      "/src/commands/CommandPalette.tsx": "useModal(open ? PALETTE_MODAL : null)",
      "/src/shortcuts/Cheatsheet.tsx": "useModal(open ? CHEATSHEET_MODAL : null)",
      "/src/ui/dialogs.tsx": "useModal({ id: `dialog:${d.id}`",
      "/src/media/Fullscreen.tsx": 'useModal({ id: "fullscreen"',
      "/src/plugins/settings/ConsentOverlay.tsx": 'useModal(current ? { id: "settings.consent"',
      "/src/inspector/grade/HslTab.tsx": 'useModal(picking ? { id: "inspector.eyedropper", block: false',
      "/src/canvas/PromptAppendModal.tsx": 'useModal(target ? { id: "canvas.promptAppend"',
      "/src/plugins/prompts/PromptPicker.tsx": "surfaces.pushModal(",
    };
    for (const [f, needle] of Object.entries(modal)) expect(SOURCES[f], f).toContain(needle);
    expect(SOURCES["/src/media/Fullscreen.tsx"].match(/useModal\(/g)?.length).toBe(2); // the node form and the src form
  });
});
