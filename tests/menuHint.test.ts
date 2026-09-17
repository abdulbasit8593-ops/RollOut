/**
 * Menu shortcut hints (2026-09-17): a trailing "(Ctrl+B)" leaves the label
 * and becomes the dim hint at the row's right edge; parentheses that are not
 * a key combo stay part of the label; an explicit hint wins.
 */
import { describe, expect, it } from "vitest";
import { splitHint } from "../src/canvas/menuHint";
import { clampToWindow } from "../src/canvas/ContextMenu";

describe("splitHint", () => {
  it("lifts a key combo out of the label", () => {
    expect(splitHint("Split here (Ctrl+B)")).toEqual({ label: "Split here", hint: "Ctrl+B" });
    expect(splitHint("Delete left of here (Q)")).toEqual({ label: "Delete left of here", hint: "Q" });
    expect(splitHint("Ungroup the compound clip (Alt+Shift+G)")).toEqual({ label: "Ungroup the compound clip", hint: "Alt+Shift+G" });
    expect(splitHint("Delete (Del)")).toEqual({ label: "Delete", hint: "Del" });
    expect(splitHint("Rotate 90° (R)")).toEqual({ label: "Rotate 90°", hint: "R" });
  });
  it("keeps parentheses that are not a shortcut, and honours an explicit hint", () => {
    expect(splitHint("Extract audio (3)")).toEqual({ label: "Extract audio", hint: "3" }); // a bare digit reads as a key — the batch count is written without parentheses elsewhere
    expect(splitHint("Create a compound clip (2 clips)")).toEqual({ label: "Create a compound clip (2 clips)" });
    expect(splitHint("Copy colour grade (temp, tint)")).toEqual({ label: "Copy colour grade (temp, tint)" });
    expect(splitHint("Paste", "Ctrl+V")).toEqual({ label: "Paste", hint: "Ctrl+V" });
    expect(splitHint("Rename…")).toEqual({ label: "Rename…" });
  });
  it("clampToWindow still keeps a menu on screen", () => {
    expect(clampToWindow(990, 10, 200, 100, 1000, 800)).toEqual({ left: 792, top: 10 });
  });
});
