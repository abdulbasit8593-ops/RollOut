/**
 * The core's key surfaces (the key router, src/shortcuts/router.ts):
 *  - chrome     F8 (the HUD), Ctrl+K (the palette) — before every other rule,
 *               on every tab and the gate (the palette and the cheatsheet close
 *               on Escape as MODALS: their own tables, src/shortcuts/useSurface.ts)
 *  - app        Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y → history.* { surface: the owner }
 *  - tab:canvas the canvas tab's keys: canvases (Ctrl+T, Ctrl+Tab, Ctrl+1…9),
 *               the left dock (Ctrl+B), the cheatsheet (?), the Navigator's
 *               search (/, while the panel is open); the Studio plugin adds
 *               the strip's Ctrl+R here (ctx.surfaces.addBindings)
 *  - canvas     `.canvas-stage-main`: the tools, the view, the selection, and
 *               the Space HOLD — pointer-routed, so Space over the canvas pans
 *               even when another panel was clicked last
 *  - inspector / navigator: extend the canvas (roots `.insp-group` and
 *               `.nav-panel`); they add no keys of their own — Delete after a
 *               click in either still deletes the selection, once
 *  - tab:docs   Esc closes the Documents tab's Library panel
 * The fixed rows come FROM the SHORTCUTS table in keymap.ts (the cheatsheet's
 * source), the rebindable ones from KEY_ACTIONS ({ action }); a row whose press
 * needs more than a fixed command gets its run here.
 */
import { APP_SURFACE, CHROME_SURFACE, registerSurface, tabSurfaceId, type Binding, type KeyInfo, type SurfaceSpec } from "../kernel/registry/surfaces";
import { ARROWS, SHORTCUTS, keyLikeOf, type ShortcutEntry, type ShortcutSurface } from "./keymap";
import { useApp } from "../state/appStore";
import { canvasIndex } from "../state/canvasIndex";
import { pasteAt } from "../canvas/clipboard";
import { lastMouse } from "../canvas/mouseTracker";
import { focusNavigatorSearch, hasNavigatorSearch } from "../navigator/searchHandle";

/** the core's Documents tab (registered in src/plugins/hostWiring.ts) */
const DOCS_TAB = "docs";
/** the canvas tab: the core's own view id */
const CANVAS_TAB = "canvas";

/** the one selected card, or null (F2, Shift+F, Shift+S act on exactly one) */
function oneSelected(): string | null {
  const ids = canvasIndex.current().selectedIds;
  return ids.length === 1 ? ids[0] : null;
}

/** the runs of the rows that need more than a fixed command */
const ROW_RUNS: Record<string, Pick<Binding, "run" | "hold">> = {
  "canvas.panHold": {
    hold: {
      down: () => {
        useApp.getState().setSpaceHeld(true);
        // a focused dock button / just-added node steals the hold — release it so the pane owns the drag
        const el = typeof document === "undefined" ? null : document.activeElement;
        if (el instanceof HTMLElement && el !== document.body) el.blur();
      },
      up: () => useApp.getState().setSpaceHeld(false),
    },
  },
  "canvas.nudge": {
    run: (k) => {
      const [dx, dy] = ARROWS[k.key];
      const step = k.shift ? 10 : 1;
      return { command: "canvas.nudgeSelection", params: { dx: dx * step, dy: dy * step } };
    },
  },
  "canvas.rename": {
    run: () => {
      const id = oneSelected();
      if (!id) return null;
      return { local: "rename bar", run: () => useApp.getState().setRenamingNode(useApp.getState().renamingNode ? null : id) }; // UI state; the bar's commit dispatches canvas.renameNode
    },
  },
  "canvas.escape": {
    run: () =>
      useApp.getState().libOpen.canvas
        ? { local: "close the Library panel", run: () => useApp.getState().setLibOpen("canvas", false) }
        : { command: "canvas.clearSelection" },
  },
  "app.undo": { run: (_k, at) => ({ command: "history.undo", params: { surface: at.owner } }) },
  "app.redo": { run: (_k, at) => ({ command: "history.redo", params: { surface: at.owner } }) },
  "tab.canvas.jump": { run: (k) => ({ command: "workspace.jumpToCanvas", params: { index: Number(k.key) } }) },
};

/** a SHORTCUTS row as a binding of its surface */
export function rowBinding(row: ShortcutEntry): Binding {
  const base = {
    id: row.id,
    label: row.label,
    match: { test: (k: KeyInfo) => row.match(keyLikeOf(k)), display: row.keys },
    repeat: row.repeat,
    ...(row.route ? { route: row.route } : {}),
    ...(row.inEditable ? { inEditable: true } : {}),
  };
  if (row.command) {
    const { name, params } = row.command;
    return { ...base, run: () => (params === undefined ? { command: name } : { command: name, params }) };
  }
  const extra = ROW_RUNS[row.id];
  if (!extra) throw new Error(`shortcut row "${row.id}" has neither a command nor a run in coreSurfaces`);
  return { ...base, ...extra };
}

const rows = (surface: ShortcutSurface): Binding[] => SHORTCUTS.filter((r) => r.surface === surface).map(rowBinding);

/** the rebindable (KEY_ACTIONS) bindings, per surface, BEFORE the fixed rows (a user's rebind wins over a fixed key, as before) */
const ACTION_BINDINGS: Record<ShortcutSurface, Binding[]> = {
  chrome: [{ id: "debug.toggleHud", label: "Show / hide the performance HUD", match: { action: "debug.toggleHud" }, repeat: "ignore", inEditable: true, run: () => ({ command: "debug.toggleHud", params: {} }) }],
  app: [],
  "tab:canvas": [
    { id: "sidebar.toggle", label: "Collapse / expand the left dock", match: { action: "sidebar.toggle" }, repeat: "ignore", run: () => ({ command: "sidebar.toggle", params: {} }) },
    // F12: focus the Navigator's node search — "mine" only while the panel is mounted (never inside a text field: the router's rule)
    { id: "nav.focusSearch", label: "Focus the Navigator's node search", match: { action: "nav.focusSearch" }, repeat: "ignore", run: () => (hasNavigatorSearch() ? { local: "focus the node search", run: () => void focusNavigatorSearch() } : null) },
  ],
  canvas: [
    { id: "canvas.copySelection", label: "Copy the selection", match: { action: "canvas.copySelection" }, repeat: "ignore", run: () => ({ command: "canvas.copySelection" }) },
    // the chooser: pastes directly, or asks selection vs workflow — then dispatches canvas.pasteGraph
    { id: "canvas.pasteGraph", label: "Paste at the pointer", match: { action: "canvas.pasteGraph" }, repeat: "ignore", run: () => ({ local: "paste chooser", run: () => pasteAt({ ...lastMouse }) }) },
    { id: "media.fullscreen", label: "Fullscreen the selected card", match: { action: "media.fullscreen" }, repeat: "ignore", run: () => { const id = oneSelected(); return id ? { command: "media.fullscreen", params: { nodeId: id } } : null; } },
    { id: "editor.screenshot", label: "Screenshot the selected video's preview", match: { action: "editor.screenshot" }, repeat: "ignore", run: () => { const id = oneSelected(); return id ? { command: "media.screenshot", params: { nodeId: id } } : null; } },
    { id: "canvas.deleteSelection", label: "Delete the selection", match: { action: "canvas.deleteSelection" }, repeat: "ignore", run: () => ({ command: "canvas.deleteSelection" }) },
    { id: "view.focusWorkflow", label: "Focus the workflow", match: { action: "view.focusWorkflow" }, repeat: "ignore", run: () => ({ command: "view.focusWorkflow" }) },
  ],
};

/** the core surface specs (a function: the rows are read when armed) */
export function coreSurfaceSpecs(): SurfaceSpec[] {
  const table = (s: ShortcutSurface) => [...ACTION_BINDINGS[s], ...rows(s)];
  return [
    { id: CHROME_SURFACE, label: "Everywhere", bindings: table("chrome") },
    { id: APP_SURFACE, label: "Every tab", bindings: table("app") },
    { id: tabSurfaceId(CANVAS_TAB), label: "Canvas tab", extends: APP_SURFACE, history: "canvas", bindings: table("tab:canvas") },
    { id: "canvas", label: "Canvas", defaultFor: [CANVAS_TAB], bindings: table("canvas") },
    { id: "inspector", label: "Inspector", extends: "canvas", bindings: [] },
    { id: "navigator", label: "Navigator", extends: "canvas", bindings: [] },
    {
      id: tabSurfaceId(DOCS_TAB),
      label: "Documents tab",
      extends: APP_SURFACE,
      bindings: [
        {
          id: "docs.closeLibrary",
          label: "Close the Library panel",
          match: { combo: "Escape" },
          repeat: "ignore",
          run: () => (useApp.getState().libOpen.docs ? { local: "close the Documents Library panel", run: () => useApp.getState().setLibOpen("docs", false) } : null),
        },
      ],
    },
  ];
}

let disarm: (() => void) | null = null;

/** register the core surfaces (idempotent; the app shell calls it once at module load, with installKeyRouter) */
export function armCoreSurfaces(): () => void {
  if (disarm) return disarm;
  const offs = coreSurfaceSpecs().map((s) => registerSurface(s));
  disarm = () => {
    for (const off of offs) off();
    disarm = null;
  };
  return disarm;
}
