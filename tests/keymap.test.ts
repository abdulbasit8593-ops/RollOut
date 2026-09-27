/**
 * The matcher side of the keymap: which fake events hit which entries, the
 * input-suppression predicate, and the one-source rule between the fixed
 * table (the cheatsheet) and the key router's core surfaces: every row with a
 * surface IS a binding there, and every fixed binding there is a row.
 * (Runs touch stores, so we assert on matching and on the results they
 * describe, not on side effects.)
 */
import { describe, expect, it } from "vitest";
import { KEY_ACTIONS, SHORTCUTS, comboMatches, isEditableTarget, keyMatches } from "../src/shortcuts/keymap";
import { coreSurfaceSpecs, rowBinding } from "../src/shortcuts/coreSurfaces";
import { keyInfoOf } from "../src/shortcuts/keyInfo";
import { COMMAND_NAME_RE } from "../src/kernel/protocol/commands";

function ev(partial: Partial<KeyboardEvent>): KeyboardEvent {
  return { key: "", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...partial } as KeyboardEvent;
}
function find(keys: string) {
  const entry = SHORTCUTS.find((s) => s.keys === keys);
  if (!entry) throw new Error(`no entry ${keys}`);
  return entry;
}

describe("keymap matching", () => {
  it("plain letters map to tools/view", () => {
    expect(find("V").match(ev({ key: "v" }))).toBe(true);
    expect(find("V").match(ev({ key: "v", ctrlKey: true }))).toBe(false);
    expect(find("F").match(ev({ key: "f" }))).toBe(true);
    expect(find("Z").match(ev({ key: "z" }))).toBe(true); // 2026-09-16: Figma's zoom tool
  });

  it("undo/redo distinguish shift", () => {
    expect(find("Ctrl + Z").match(ev({ key: "z", ctrlKey: true }))).toBe(true);
    expect(find("Ctrl + Z").match(ev({ key: "z", ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(find("Ctrl + Shift + Z").match(ev({ key: "Z", ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(find("Ctrl + Shift + Z").match(ev({ key: "y", ctrlKey: true }))).toBe(true);
  });

  it("meta works like ctrl", () => {
    expect(find("Ctrl + D").match(ev({ key: "d", metaKey: true }))).toBe(true);
  });

  it("every row has a surface (or is a display-only canvas gesture), and its id is unique", () => {
    for (const s of SHORTCUTS) expect([null, "chrome", "app", "tab:canvas", "canvas"], s.id).toContain(s.surface);
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
  });
});

describe("isEditableTarget", () => {
  it("suppresses inside inputs/textareas only", () => {
    const make = (tagName: string, editable = false) =>
      ({ target: { tagName, isContentEditable: editable } }) as unknown as Event;
    expect(isEditableTarget(make("TEXTAREA"))).toBe(true);
    expect(isEditableTarget(make("INPUT"))).toBe(true);
    expect(isEditableTarget(make("DIV"))).toBe(false);
    expect(isEditableTarget(make("DIV", true))).toBe(true);
    expect(isEditableTarget({ target: null } as unknown as Event)).toBe(false);
  });
});

describe("the fixed table and the core surfaces are one source", () => {
  it("every row with a surface becomes a binding of that surface (a command row or a run in coreSurfaces), in its table", () => {
    const specs = coreSurfaceSpecs();
    for (const row of SHORTCUTS) {
      if (!row.surface) continue;
      expect(() => rowBinding(row), row.id).not.toThrow();
      const spec = specs.find((sp) => sp.id === row.surface);
      expect(spec?.bindings.some((b) => b.id === row.id), `${row.id} in ${row.surface}`).toBe(true);
    }
  });

  it("every fixed-key binding of a core surface is a SHORTCUTS row (the cheatsheet cannot miss a key); the rest are rebindable KEY_ACTIONS", () => {
    const rowIds = new Set(SHORTCUTS.map((r) => r.id));
    const actionIds = new Set(KEY_ACTIONS.map((a) => a.id));
    /** fixed keys of tabs the canvas cheatsheet does not describe, each with a reason */
    const OFF_SHEET: Record<string, string> = { "docs.closeLibrary": "the Documents tab's Esc; the cheatsheet is the canvas tab's" };
    for (const spec of coreSurfaceSpecs())
      for (const b of spec.bindings) {
        if ("action" in b.match) {
          expect(actionIds.has(b.match.action) || b.match.action.startsWith("studio.key."), `${spec.id}/${b.id}`).toBe(true);
          continue;
        }
        expect(rowIds.has(b.id) || b.id in OFF_SHEET, `${spec.id}/${b.id}`).toBe(true);
      }
  });

  it("a command row describes its command without running anything (dispatch happens in the router)", () => {
    const at = { owner: "canvas", surface: "canvas" };
    expect(rowBinding(find("V")).run!(keyInfoOf(ev({ key: "v" })), at)).toEqual({ command: "tool.set", params: { tool: "select" } });
    expect(rowBinding(find("Ctrl + 1…9")).run!(keyInfoOf(ev({ key: "3", ctrlKey: true })), at)).toEqual({ command: "workspace.jumpToCanvas", params: { index: 3 } });
    expect(find("Ctrl + 1…9").match(ev({ key: "3", ctrlKey: true, shiftKey: true }))).toBe(false); // Ctrl+Shift+digit is not a jump
  });

  it("undo / redo pass the surface that owned the key (history.* follows the panel clicked last)", () => {
    const at = { owner: "studio.strip", surface: "app" };
    expect(rowBinding(find("Ctrl + Z")).run!(keyInfoOf(ev({ key: "z", ctrlKey: true })), at)).toEqual({ command: "history.undo", params: { surface: "studio.strip" } });
    expect(rowBinding(find("Ctrl + Shift + Z")).run!(keyInfoOf(ev({ key: "Z", ctrlKey: true, shiftKey: true })), at)).toEqual({ command: "history.redo", params: { surface: "studio.strip" } });
  });

  it("KEY_ACTIONS canvas ids are command names; editor ids stay local transport keys", () => {
    expect(KEY_ACTIONS.map((a) => a.id).filter((id) => id.startsWith("canvas."))).toEqual(["canvas.deleteSelection", "canvas.copySelection", "canvas.pasteGraph"]);
    for (const a of KEY_ACTIONS) expect(a.id).toMatch(COMMAND_NAME_RE);
  });

  it("the palette row is chrome: every tab, even inside a text field", () => {
    const k = find("Ctrl + K");
    expect(k.surface).toBe("chrome");
    expect(k.inEditable).toBe(true);
    expect(k.match(ev({ key: "k", ctrlKey: true }))).toBe(true);
  });

  it("comboMatches / keyMatches: exact modifiers, Space by name, Cmd = Ctrl", () => {
    expect(comboMatches(ev({ key: " " }), "Space")).toBe(true);
    expect(comboMatches(ev({ key: " ", ctrlKey: true }), "Space")).toBe(false);
    expect(comboMatches(ev({ key: "z", metaKey: true, shiftKey: true }), "Ctrl+Shift+Z")).toBe(true);
    expect(keyMatches(keyInfoOf(ev({ key: "Escape" })), { combo: "Escape" })).toBe(true);
    expect(keyMatches(keyInfoOf(ev({ key: "F8" })), { action: "debug.toggleHud" })).toBe(true);
    expect(keyMatches(keyInfoOf(ev({ key: "?" })), { test: (k) => k.key === "?", display: "?" })).toBe(true);
  });
});
