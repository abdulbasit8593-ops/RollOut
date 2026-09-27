/**
 * Every FIXED keyboard shortcut in the app lives in THIS list. The `?`
 * cheatsheet renders from it, and the key router's core surfaces
 * (src/shortcuts/coreSurfaces.ts) BIND from it: each row names its surface
 * and its binding id, so a row the cheat sheet shows is a key that works, and
 * a fixed key that works is a row the cheat sheet shows (tests/keymap.test.ts).
 * The rebindable keys are the second layer below (KEY_ACTIONS, Settings →
 * Shortcuts).
 *
 * A row is DATA: the display text, the surface, the repeat policy, a
 * predicate over the key, and the command a press dispatches (source
 * "keyboard"). Rows whose press needs more than a fixed command (the digit of
 * Ctrl+1…9, the arrow of a nudge, the owner of an undo, the Space hold) get
 * their run in coreSurfaces. This file imports only the DOM-free kernel
 * registries, so tests/keymap.test.ts runs in Node.
 *
 * Deliberately unbound: Ctrl+W (browsers/OS windows own it) — close canvases
 * from the tab strip instead.
 */
import type { KeyInfo, KeyMatch, RepeatPolicy } from "../kernel/registry/surfaces";
export { isEditableTarget } from "./keyInfo";

/** the key fields a row predicate reads (a KeyboardEvent fits, and so does keyLikeOf(KeyInfo)) */
export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** the core surfaces a fixed row binds to (null = display only: a gesture the cheat sheet teaches) */
export type ShortcutSurface = "chrome" | "app" | "tab:canvas" | "canvas";

export interface ShortcutEntry {
  /** the binding id inside its surface */
  id: string;
  keys: string; // display text, e.g. "Ctrl+Z"
  label: string;
  group: "Tools" | "View" | "Edit" | "Canvases" | "Help";
  surface: ShortcutSurface | null;
  repeat: RepeatPolicy;
  match: (e: KeyLike) => boolean;
  /** the command a press dispatches; absent = coreSurfaces supplies the run (or the hold) */
  command?: { name: string; params?: unknown };
  route?: "pointer";
  inEditable?: boolean;
}

/** ctrl on Windows/Linux, cmd on macOS — treated the same everywhere. */
function ctrl(e: KeyLike): boolean {
  return e.ctrlKey || e.metaKey;
}
function plain(e: KeyLike, key: string): boolean {
  return !ctrl(e) && !e.altKey && e.key.toLowerCase() === key;
}
/** Shift + a digit: the produced character differs per layout ("!" on US), so the physical key (`code`) counts too */
function shiftDigit(e: KeyLike, digit: string, produced: string): boolean {
  return e.shiftKey && !ctrl(e) && !e.altKey && (e.code === `Digit${digit}` || e.key === digit || e.key === produced);
}
const cmd = (name: string, params?: unknown) => (params === undefined ? { name } : { name, params });
const never = () => false;

/** the arrows' direction (a nudge: Figma's 1 px, Shift 10 px) */
export const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export const SHORTCUTS: ShortcutEntry[] = [
  // Tools -------------------------------------------------------------
  { id: "canvas.tool.select", keys: "V", label: "Select tool", group: "Tools", surface: "canvas", repeat: "ignore", match: (e) => plain(e, "v"), command: cmd("tool.set", { tool: "select" }) },
  { id: "canvas.tool.hand", keys: "H", label: "Hand tool (pan)", group: "Tools", surface: "canvas", repeat: "ignore", match: (e) => plain(e, "h"), command: cmd("tool.set", { tool: "hand" }) },
  // the one pointer-routed key: Space belongs to the surface UNDER THE POINTER (over the canvas it pans, even with the strip open)
  { id: "canvas.panHold", keys: "Space (hold)", label: "Temporary hand tool (pointer over the canvas)", group: "Tools", surface: "canvas", repeat: "ignore", route: "pointer", match: (e) => e.key === " " && !ctrl(e) && !e.shiftKey && !e.altKey },

  // View ---------------------------------------------------------------
  { id: "canvas.fit", keys: "F", label: "Fit everything in view", group: "View", surface: "canvas", repeat: "ignore", match: (e) => plain(e, "f"), command: cmd("view.fitAll") },
  { id: "canvas.tool.zoom", keys: "Z", label: "Zoom tool (click = in, Alt + click = out, drag = zoom to the box)", group: "Tools", surface: "canvas", repeat: "ignore", match: (e) => plain(e, "z") && !e.shiftKey, command: cmd("tool.set", { tool: "zoom" }) },
  { id: "canvas.fitShift", keys: "Shift + 1", label: "Zoom to fit", group: "View", surface: "canvas", repeat: "ignore", match: (e) => shiftDigit(e, "1", "!"), command: cmd("view.fitAll") },
  { id: "canvas.zoomSelection", keys: "Shift + 2", label: "Zoom to selection", group: "View", surface: "canvas", repeat: "ignore", match: (e) => shiftDigit(e, "2", "@"), command: cmd("view.zoomToSelection") },
  { id: "canvas.zoom100Shift", keys: "Shift + 0", label: "Zoom to 100%", group: "View", surface: "canvas", repeat: "ignore", match: (e) => shiftDigit(e, "0", ")"), command: cmd("view.zoomTo", { zoom: 1 }) },
  { id: "canvas.zoomIn", keys: "+ / Ctrl + =", label: "Zoom in", group: "View", surface: "canvas", repeat: "allow", match: (e) => !e.altKey && (e.key === "=" || e.key === "+"), command: cmd("view.zoomIn") },
  { id: "canvas.zoomOut", keys: "- / Ctrl + -", label: "Zoom out", group: "View", surface: "canvas", repeat: "allow", match: (e) => !e.altKey && (e.key === "-" || e.key === "_"), command: cmd("view.zoomOut") },
  { id: "canvas.zoom100", keys: "Ctrl + 0", label: "Zoom to 100%", group: "View", surface: "canvas", repeat: "ignore", match: (e) => ctrl(e) && e.key === "0", command: cmd("view.zoomTo", { zoom: 1 }) },
  // the gesture engine (src/canvas/useGestures.ts) — listed so the cheatsheet teaches it
  { id: "canvas.wheelZoom", keys: "Ctrl + wheel / pinch", label: "Zoom about the cursor (scroll pans; Shift + scroll pans sideways)", group: "View", surface: null, repeat: "allow", match: never },
  { id: "canvas.nudge", keys: "Arrows", label: "Nudge the selection 1 px (Shift: 10 px)", group: "Edit", surface: "canvas", repeat: "allow", match: (e) => e.key in ARROWS && !ctrl(e) && !e.altKey },

  // Edit ---------------------------------------------------------------
  { id: "canvas.delete", keys: "Delete", label: "Delete selection", group: "Edit", surface: "canvas", repeat: "ignore", match: (e) => !ctrl(e) && (e.key === "Delete" || e.key === "Backspace"), command: cmd("canvas.deleteSelection") },
  { id: "canvas.selectAll", keys: "Ctrl + A", label: "Select all", group: "Edit", surface: "canvas", repeat: "ignore", match: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === "a", command: cmd("canvas.selectAll") },
  { id: "canvas.duplicate", keys: "Ctrl + D", label: "Duplicate selection", group: "Edit", surface: "canvas", repeat: "ignore", match: (e) => ctrl(e) && e.key.toLowerCase() === "d", command: cmd("canvas.duplicateSelection") },
  { id: "canvas.rename", keys: "F2", label: "Rename the selected card", group: "Edit", surface: "canvas", repeat: "ignore", match: (e) => e.key === "F2" && !ctrl(e) && !e.altKey },
  // undo / redo follow the ACTIVE surface on every tab: the router passes the owner to history.* (coreSurfaces)
  { id: "app.undo", keys: "Ctrl + Z", label: "Undo (the panel you clicked last)", group: "Edit", surface: "app", repeat: "allow", match: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === "z" },
  { id: "app.redo", keys: "Ctrl + Shift + Z", label: "Redo", group: "Edit", surface: "app", repeat: "allow", match: (e) => (ctrl(e) && e.shiftKey && e.key.toLowerCase() === "z") || (ctrl(e) && e.key.toLowerCase() === "y") },
  { id: "canvas.escape", keys: "Esc", label: "Clear selection / close the Library panel", group: "Edit", surface: "canvas", repeat: "ignore", match: (e) => e.key === "Escape" },

  // Canvases -----------------------------------------------------------
  { id: "tab.canvas.new", keys: "Ctrl + T", label: "New canvas", group: "Canvases", surface: "tab:canvas", repeat: "ignore", match: (e) => ctrl(e) && e.key.toLowerCase() === "t", command: cmd("workspace.createCanvas") },
  { id: "tab.canvas.next", keys: "Ctrl + Tab", label: "Next canvas", group: "Canvases", surface: "tab:canvas", repeat: "ignore", match: (e) => ctrl(e) && !e.shiftKey && e.key === "Tab", command: cmd("workspace.cycleCanvas", { dir: 1 }) },
  { id: "tab.canvas.prev", keys: "Ctrl + Shift + Tab", label: "Previous canvas", group: "Canvases", surface: "tab:canvas", repeat: "ignore", match: (e) => ctrl(e) && e.shiftKey && e.key === "Tab", command: cmd("workspace.cycleCanvas", { dir: -1 }) },
  { id: "tab.canvas.jump", keys: "Ctrl + 1…9", label: "Jump to canvas 1…9", group: "Canvases", surface: "tab:canvas", repeat: "ignore", match: (e) => ctrl(e) && !e.shiftKey && !e.altKey && e.key.length === 1 && e.key >= "1" && e.key <= "9" },

  // Help ---------------------------------------------------------------
  { id: "tab.canvas.cheatsheet", keys: "?", label: "Show this cheatsheet", group: "Help", surface: "tab:canvas", repeat: "ignore", match: (e) => e.key === "?", command: cmd("help.toggleCheatsheet") },
  // chrome: before every other rule, on every tab and the gate, even inside a text field (D6)
  { id: "chrome.palette", keys: "Ctrl + K", label: "Command palette (every tab)", group: "Help", surface: "chrome", repeat: "ignore", inEditable: true, match: (e) => ctrl(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k", command: cmd("help.togglePalette") },
  { id: "chrome.closeOverlay", keys: "Esc", label: "Close the command palette / this cheatsheet", group: "Help", surface: "chrome", repeat: "ignore", match: (e) => e.key === "Escape" },
];

/** a KeyInfo as the row predicates read it */
export function keyLikeOf(k: KeyInfo): KeyLike {
  return { key: k.key, code: k.code, ctrlKey: k.ctrl, metaKey: false, shiftKey: k.shift, altKey: k.alt };
}

/* ===================== rebindable actions (Settings-editable) =====================
 * A second, user-editable layer on top of the fixed table above. Every
 * action has a default combo; overrides persist; a binding that names one
 * ({ action: id }) resolves it at press time (keyMatches), and the few
 * remaining listeners call matchesKey(e, id). The canvas.* ids ARE the command names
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

/** Does a key match a combo in the KEY_ACTIONS grammar ("Ctrl+Shift+Z", "Space", "ArrowLeft")? Exact modifiers; Cmd counts as Ctrl. */
export function comboMatches(e: KeyLike, combo: string): boolean {
  if (!combo) return false;
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  if ((e.ctrlKey || e.metaKey) !== parts.includes("Ctrl")) return false;
  if (e.shiftKey !== parts.includes("Shift")) return false;
  if (e.altKey !== parts.includes("Alt")) return false;
  return normalizeKeyName(e.key) === key;
}

/** Does the event match the (possibly overridden) combo for the action? */
export function matchesKey(e: KeyLike, actionId: string): boolean {
  return comboMatches(e, keyOf(actionId));
}

/** the key router's matcher: a binding's KeyMatch against a KeyInfo (an action resolves through the user's overrides at press time) */
export function keyMatches(k: KeyInfo, m: KeyMatch): boolean {
  if ("action" in m) return comboMatches(keyLikeOf(k), keyOf(m.action));
  if ("combo" in m) return comboMatches(keyLikeOf(k), m.combo);
  return m.test(k);
}

/** what a cheat sheet or Settings prints for a binding's key */
export function displayOf(m: KeyMatch): string {
  if ("action" in m) return keyOf(m.action);
  if ("combo" in m) return m.combo;
  return m.display;
}
