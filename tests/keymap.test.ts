/**
 * The matcher side of the keymap: which fake events hit which entries, and
 * the input-suppression predicate. (Actions touch stores/react-flow, so we
 * assert on matching, not side effects.)
 */
import { describe, expect, it } from "vitest";
import { SHORTCUTS, isEditableTarget } from "../src/shortcuts/keymap";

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
    expect(find("Z").match(ev({ key: "z" }))).toBe(true);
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
