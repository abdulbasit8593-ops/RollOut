/**
 * Every keyboard shortcut in the app lives in THIS list. The `?` cheatsheet
 * renders from it, so the list is also the documentation — add an entry here
 * and it ships with its own help text.
 *
 * Phase 2: every action DISPATCHES A COMMAND BY NAME (source "keyboard");
 * the bodies live behind the bus (src/commands/). This file therefore imports
 * only the DOM-free kernel bus and the app store (read-only, for the Esc
 * cascade) — never the registration module or anything that touches
 * `window` at import time — so tests/keymap.test.ts runs in Node.
 *
 * Deliberately unbound: Ctrl+W (browsers/OS windows own it) — close canvases
 * from the tab strip instead.
 */
import { useApp } from "../state/appStore";
import { dispatch } from "../kernel/commands/bus";

export interface ShortcutEntry {
  keys: string; // display text, e.g. "Ctrl+Z"
  label: string;
  group: "Tools" | "View" | "Edit" | "Canvases" | "Help";
  match: (e: KeyboardEvent) => boolean;
  action: () => void;
}

/** ctrl on Windows/Linux, cmd on macOS — treated the same everywhere. */
function ctrl(e: KeyboardEvent): boolean {
  return e.ctrlKey || e.metaKey;
}
function plain(e: KeyboardEvent, key: string): boolean {
  return !ctrl(e) && !e.altKey && e.key.toLowerCase() === key;
}
/** Shift + a digit: the produced character differs per layout ("!" on US), so the physical key (`code`) counts too */
function shiftDigit(e: KeyboardEvent, digit: string, produced: string): boolean {
  return e.shiftKey && !ctrl(e) && !e.altKey && (e.code === `Digit${digit}` || e.key === digit || e.key === produced);
}

/** A row action: dispatch one command as the keyboard. Failures are values (a toast is the UI's job). */
const key = (name: string, params?: unknown) => () => {
  void dispatch(name, params, { source: "keyboard" });
};

export const SHORTCUTS: ShortcutEntry[] = [
  // Tools -------------------------------------------------------------
  {
    keys: "V",
    label: "Select tool",
    group: "Tools",
    match: (e) => plain(e, "v"),
    action: key("tool.set", { tool: "select" }),
  },
  {
    keys: "H",
    label: "Hand tool (pan)",
    group: "Tools",
    match: (e) => plain(e, "h"),
    action: key("tool.set", { tool: "hand" }),
  },
  {
    keys: "Space (hold)",
    label: "Temporary hand tool",
    group: "Tools",
    match: () => false, // handled specially in useShortcuts (keydown+keyup)
    action: () => undefined,
  },

  // View ---------------------------------------------------------------
  {
    keys: "F",
    label: "Fit everything in view",
    group: "View",
    match: (e) => plain(e, "f"),
    action: key("view.fitAll"),
  },
  {
    keys: "Z",
    label: "Zoom tool (click = in, Alt + click = out, drag = zoom to the box)",
    group: "Tools",
    match: (e) => plain(e, "z") && !e.shiftKey,
    action: key("tool.set", { tool: "zoom" }),
  },
  {
    keys: "Shift + 1",
    label: "Zoom to fit",
    group: "View",
    match: (e) => shiftDigit(e, "1", "!"),
    action: key("view.fitAll"),
  },
  {
    keys: "Shift + 2",
    label: "Zoom to selection",
    group: "View",
    match: (e) => shiftDigit(e, "2", "@"),
    action: key("view.zoomToSelection"),
  },
  {
    keys: "Shift + 0",
    label: "Zoom to 100%",
    group: "View",
    match: (e) => shiftDigit(e, "0", ")"),
    action: key("view.zoomTo", { zoom: 1 }),
  },
  {
    keys: "+ / Ctrl + =",
    label: "Zoom in",
    group: "View",
    match: (e) => !e.altKey && (e.key === "=" || e.key === "+"),
    action: key("view.zoomIn"),
  },
  {
    keys: "- / Ctrl + -",
    label: "Zoom out",
    group: "View",
    match: (e) => !e.altKey && (e.key === "-" || e.key === "_"),
    action: key("view.zoomOut"),
  },
  {
    keys: "Ctrl + 0",
    label: "Zoom to 100%",
    group: "View",
    match: (e) => ctrl(e) && e.key === "0",
    action: key("view.zoomTo", { zoom: 1 }),
  },
  {
    keys: "Ctrl + wheel / pinch",
    label: "Zoom about the cursor (scroll pans; Shift + scroll pans sideways)",
    group: "View",
    match: () => false, // the gesture engine (src/canvas/useGestures.ts) — listed so the cheatsheet teaches it
    action: () => undefined,
  },
  {
    keys: "Arrows",
    label: "Nudge the selection 1 px (Shift: 10 px)",
    group: "Edit",
    match: () => false, // needs the arrow — handled in dispatchShortcut
    action: () => undefined,
  },

  // Edit ---------------------------------------------------------------
  {
    keys: "Delete",
    label: "Delete selection",
    group: "Edit",
    match: (e) => !ctrl(e) && (e.key === "Delete" || e.key === "Backspace"),
    action: key("canvas.deleteSelection"),
  },
  {
    keys: "Ctrl + A",
    label: "Select all",
    group: "Edit",
    match: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === "a",
    action: key("canvas.selectAll"),
  },
  {
    keys: "Ctrl + D",
    label: "Duplicate selection",
    group: "Edit",
    match: (e) => ctrl(e) && e.key.toLowerCase() === "d",
    action: key("canvas.duplicateSelection"),
  },
  {
    keys: "Ctrl + Z",
    label: "Undo",
    group: "Edit",
    match: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === "z",
    action: key("history.undo"), // FP2-4: the focused surface's history (the canvas here; the timeline on the Studio tab)
  },
  {
    keys: "Ctrl + Shift + Z",
    label: "Redo",
    group: "Edit",
    match: (e) => (ctrl(e) && e.shiftKey && e.key.toLowerCase() === "z") || (ctrl(e) && e.key.toLowerCase() === "y"),
    action: key("history.redo"),
  },
  {
    keys: "Esc",
    label: "Clear selection / close overlay",
    group: "Edit",
    match: (e) => e.key === "Escape",
    action: () => {
      const app = useApp.getState();
      if (app.cheatsheetOpen) return key("help.toggleCheatsheet", { open: false })();
      if (app.paletteOpen) return key("help.togglePalette", { open: false })();
      key("canvas.clearSelection")();
    },
  },

  // Canvases -----------------------------------------------------------
  {
    keys: "Ctrl + T",
    label: "New canvas",
    group: "Canvases",
    match: (e) => ctrl(e) && e.key.toLowerCase() === "t",
    action: key("workspace.createCanvas"),
  },
  {
    keys: "Ctrl + Tab",
    label: "Next canvas",
    group: "Canvases",
    match: (e) => ctrl(e) && !e.shiftKey && e.key === "Tab",
    action: key("workspace.cycleCanvas", { dir: 1 }),
  },
  {
    keys: "Ctrl + Shift + Tab",
    label: "Previous canvas",
    group: "Canvases",
    match: (e) => ctrl(e) && e.shiftKey && e.key === "Tab",
    action: key("workspace.cycleCanvas", { dir: -1 }),
  },
  {
    keys: "Ctrl + 1…9",
    label: "Jump to canvas 1…9",
    group: "Canvases",
    match: (e) => ctrl(e) && !e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "9",
    action: () => undefined, // needs the digit — handled in dispatchShortcut
  },

  // Help ---------------------------------------------------------------
  {
    keys: "?",
    label: "Show this cheatsheet",
    group: "Help",
    match: (e) => e.key === "?",
    action: key("help.toggleCheatsheet"),
  },
  {
    keys: "Ctrl + K",
    label: "Command palette (every tab)",
    group: "Help",
    match: () => false, // handled in useShortcuts BEFORE the canvas-only gate, like Esc
    action: () => undefined,
  },
];

/** input types that take no typing — a slider, a checkbox, a button keep the keyboard shortcuts (Ctrl+Z after a drag, FP1-2 fix) */
const NON_TEXT_INPUTS = new Set(["range", "checkbox", "radio", "button", "submit", "reset", "color", "file", "image"]);

/** true when the event target is a place people TYPE. (Duck-typed so it's testable outside a browser.) */
export function isEditableTarget(e: Event): boolean {
  const t = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
  if (!t || typeof t.tagName !== "string") return false;
  const tag = t.tagName;
  if (tag === "INPUT") return !(typeof t.type === "string" && NON_TEXT_INPUTS.has(t.type.toLowerCase()));
  return tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
}

/**
 * Run the first matching shortcut. Returns true when one handled the event.
 * (Pure enough to unit-test with fake event objects.)
 */
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function dispatchShortcut(e: KeyboardEvent): boolean {
  // Ctrl+1..9 needs the digit, so it's special-cased before the table.
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key >= "1" && e.key <= "9") {
    void dispatch("workspace.jumpToCanvas", { index: Number(e.key) }, { source: "keyboard" });
    return true;
  }
  // the arrows nudge the selection (Figma: 1 px, Shift 10 px) — the direction needs the key
  const nudge = ARROWS[e.key];
  if (nudge && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const step = e.shiftKey ? 10 : 1;
    void dispatch("canvas.nudgeSelection", { dx: nudge[0] * step, dy: nudge[1] * step }, { source: "keyboard" });
    return true;
  }
  for (const entry of SHORTCUTS) {
    if (entry.match(e)) {
      entry.action();
      return true;
    }
  }
  return false;
}

/* ===================== rebindable actions (Settings-editable) =====================
 * A second, user-editable layer on top of the fixed table above. Every
 * action has a default combo; overrides persist; consumers call
 * matchesKey(e, id) at event time. The canvas.* ids ARE the command names
 * they trigger (Phase 2, D4); the editor.* ids are local video-transport
 * keys handled inside the Library editor and the fullscreen overlay. */
import { create } from "zustand";
import { getRegisteredKeyAction, listRegisteredKeyActions } from "../kernel/registry/keyActions";

export interface KeyAction {
  id: string;
  label: string;
  def: string;
}

export const KEY_ACTIONS: KeyAction[] = [
  { id: "canvas.deleteSelection", label: "Canvas · delete selection", def: "D" },
  { id: "canvas.copySelection", label: "Canvas · copy selection", def: "Ctrl+C" },
  { id: "canvas.pasteGraph", label: "Canvas · paste", def: "Ctrl+V" },
  { id: "editor.playPause", label: "Video · play / pause", def: "Ctrl+Space" },
  { id: "editor.restart", label: "Video · restart from In point", def: "Ctrl+Shift+Space" },
  // FP3-1: the screenshot is back on the canvas (media.screenshot) — plain F is "fit everything" there, so Shift+S by default
  { id: "editor.screenshot", label: "Video · take screenshot", def: "Shift+S" },
  { id: "editor.seekBackFrames", label: "Video · back 3 frames", def: "ArrowLeft" },
  { id: "editor.seekFwdFrames", label: "Video · forward 3 frames", def: "ArrowRight" },
  { id: "editor.seekBack5s", label: "Video · back 5 seconds", def: "Ctrl+ArrowLeft" },
  { id: "editor.seekFwd5s", label: "Video · forward 5 seconds", def: "Ctrl+ArrowRight" },
  // FP1-2: the fullscreen toggle — plain F was taken twice (fit everything; the editor's screenshot), so Shift+F by default
  { id: "media.fullscreen", label: "Media · fullscreen (toggle)", def: "Shift+F" },
  // FP1-4: the left dock — Ctrl+B was free in the fixed table (A/D/Z/Y/T, Tab, ±, 0 are taken)
  { id: "sidebar.toggle", label: "Sidebar · collapse / expand the left dock", def: "Ctrl+B" },
  { id: "debug.toggleHud", label: "Debug · show / hide the performance HUD", def: "F8" }, // 2026-09-20: Ctrl+Shift+D never reached the page — the WebView keeps the browser's own accelerator chords
  // FP1-4 / F12: the Navigator's search focus is rebindable and cheat-sheet visible; it only fires outside editables
  { id: "nav.focusSearch", label: "Navigator · focus the node search", def: "/" },
  // FP3-0: close every panel and see the whole workflow (Ctrl+Space; inside the fullscreen viewer and the Library preview the same chord is play / pause — their capture-phase listeners win while mounted)
  { id: "view.focusWorkflow", label: "View · focus the workflow (close panels, fit everything)", def: "Ctrl+Space" },
];

/** Pre-Phase-2 ids → command names, so saved rebinds survive the rename. */
const RENAMED_ACTIONS: Record<string, string> = {
  "canvas.delete": "canvas.deleteSelection",
  "canvas.copy": "canvas.copySelection",
  "canvas.paste": "canvas.pasteGraph",
};

interface KeymapState {
  overrides: Record<string, string>;
  setKey: (actionId: string, combo: string | null) => void;
}

function loadOverrides(): Record<string, string> {
  try {
    if (typeof localStorage === "undefined") return {};
    const parsed = JSON.parse(localStorage.getItem("bcv:keys") ?? "{}") as Record<string, string>;
    let changed = false;
    for (const [oldId, newId] of Object.entries(RENAMED_ACTIONS)) {
      if (oldId in parsed) {
        parsed[newId] = parsed[oldId];
        delete parsed[oldId];
        changed = true;
      }
    }
    if (changed) localStorage.setItem("bcv:keys", JSON.stringify(parsed));
    return parsed;
  } catch {
    return {};
  }
}

export const useKeymap = create<KeymapState>((set) => ({
  overrides: loadOverrides(),
  setKey: (actionId, combo) =>
    set((s) => {
      const overrides = { ...s.overrides };
      if (combo == null) delete overrides[actionId];
      else overrides[actionId] = combo;
      localStorage.setItem("bcv:keys", JSON.stringify(overrides));
      return { overrides };
    }),
}));

/** every rebindable action: the core list + what plugins registered through ctx.keys (FP2-4) */
export function listKeyActions(): KeyAction[] {
  return [...KEY_ACTIONS, ...listRegisteredKeyActions().map((a) => ({ id: a.id, label: a.label, def: a.def }))];
}

export function keyOf(actionId: string): string {
  const o = useKeymap.getState().overrides[actionId];
  if (o) return o;
  return KEY_ACTIONS.find((a) => a.id === actionId)?.def ?? getRegisteredKeyAction(actionId)?.def ?? "";
}

function normalizeKeyName(k: string): string {
  if (k === " ") return "Space";
  return k.length === 1 ? k.toUpperCase() : k;
}

/** Build a combo string from a keyboard event (the Settings recorder). */
export function comboFromEvent(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): string | null {
  const k = e.key;
  if (k === "Control" || k === "Shift" || k === "Alt" || k === "Meta") return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.shiftKey) parts.push("Shift");
  if (e.altKey) parts.push("Alt");
  parts.push(normalizeKeyName(k));
  return parts.join("+");
}

/** Does the event match the (possibly overridden) combo for the action? */
export function matchesKey(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean },
  actionId: string,
): boolean {
  const combo = keyOf(actionId);
  if (!combo) return false;
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  if ((e.ctrlKey || e.metaKey) !== parts.includes("Ctrl")) return false;
  if (e.shiftKey !== parts.includes("Shift")) return false;
  if (e.altKey !== parts.includes("Alt")) return false;
  return normalizeKeyName(e.key) === key;
}
