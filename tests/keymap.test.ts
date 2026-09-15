/**
 * The matcher side of the keymap: which fake events hit which entries, and
 * the input-suppression predicate. (Actions touch stores/react-flow, so we
 * assert on matching, not side effects.)
 */
import { describe, expect, it } from "vitest";
import { KEY_ACTIONS, SHORTCUTS, dispatchShortcut, isEditableTarget } from "../src/shortcuts/keymap";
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

  it("every entry has a group the cheatsheet renders", () => {
    const groups = new Set(SHORTCUTS.map((s) => s.group));
    expect([...groups].sort()).toEqual(["Canvases", "Edit", "Help", "Tools", "View"]);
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

describe("keymap dispatches through the bus (Phase 2)", () => {
  it("every SHORTCUTS action and the Ctrl+digit path run without a registered bus (they dispatch by name; failures are values)", () => {
    for (const s of SHORTCUTS) expect(() => s.action()).not.toThrow();
    expect(dispatchShortcut(ev({ key: "3", ctrlKey: true }))).toBe(true);
    expect(dispatchShortcut(ev({ key: "3", ctrlKey: true, shiftKey: true }))).toBe(false); // Ctrl+Shift+digit is not a jump
  });

  it("KEY_ACTIONS canvas ids are command names; editor ids stay local transport keys", () => {
    expect(KEY_ACTIONS.map((a) => a.id).filter((id) => id.startsWith("canvas."))).toEqual(["canvas.deleteSelection", "canvas.copySelection", "canvas.pasteGraph"]);
    for (const a of KEY_ACTIONS) expect(a.id).toMatch(COMMAND_NAME_RE);
  });

  it("the palette row is display-only in the table (handled before the canvas gate) and lives in Help", () => {
    const k = find("Ctrl + K");
    expect(k.group).toBe("Help");
    expect(k.match(ev({ key: "k", ctrlKey: true }))).toBe(false);
  });
});
