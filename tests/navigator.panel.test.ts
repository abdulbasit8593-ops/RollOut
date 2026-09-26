/**
 * FP1-4 — the Navigator panel's pure parts: the in-house windower (which
 * rows to render, the spacers, scroll-into-view) and match highlighting
 * (case-insensitive, overlaps merged); plus the panel's source contract.
 */
import { describe, expect, it } from "vitest";
import { OVERSCAN, ROW_H, WINDOW_THRESHOLD, scrollToRow, windowRows } from "../src/navigator/windower";
import { highlightSegments } from "../src/navigator/highlight";

const SOURCES = import.meta.glob("/src/navigator/NavigatorPanel.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the panel in the source (I18, F10, F12, decision 6)", () => {
  it("every change is a command, the index's navigator model is the only model, search is debounced 60 ms, `/` respects editables, the tree windows past the threshold, no type literals", () => {
    const src = SOURCES["/src/navigator/NavigatorPanel.tsx"];
    for (const call of ['run("nav.focusNode"', 'run("nav.select"', 'run("node.rename"', 'run("workspace.switchCanvas"', 'run("workspace.createCanvas"', 'run("workspace.renameCanvas"', 'run("workspace.duplicateCanvas"', 'run("workspace.deleteCanvas"', 'run("project.enter"', 'run("project.leave"', 'run("canvas.pasteGraph"', 'run("canvas.deleteSelection"']) {
      expect(src, call).toContain(call);
    }
    expect(src).toContain('run("canvas.copySelection", { scope: "upstream" })'); // "copy with workflow" = upstream (Appendix A)
    expect(src).toContain('run("canvas.copySelection", { scope: "upstream+results" })');
    expect(src).toContain("useNavigatorModel("); // the model is the graph index's (buildNavigator behind it, rebuilt once per structure change — C2b)
    expect(src).toContain('useCanvasKey("selectedKey")');
    expect(src).not.toMatch(/\buseCanvas\s*\(/); // never a whole-graph selector (tests/canvasSelectors.gate.test.ts)
    expect(src).toContain("searchNavigator(");
    expect(src).toContain("const SEARCH_DEBOUNCE_MS = 60");
    expect(src).toContain("isEditableTarget(e)");
    expect(src).toContain('matchesKey(e, "nav.focusSearch")'); // F12: the search key is rebindable, never a hard-coded "/"
    expect(src).toContain('matchesKey(e, "canvas.deleteSelection")'); // and so is delete
    expect(src).toContain("selectionSyncPlan("); // the sync runs on selection changes only (review S1)
    expect(src).toMatch(/\}, \[selectedJoined\]\);/);
    expect(src).toContain("list.length > WINDOW_THRESHOLD");
    expect(src).not.toMatch(/canvasStore\.getState\(\)|\.mutate\(|updateNodeData|\.snapshot\(/); // the panel READS through the graph index and never writes the store
    expect(src).not.toMatch(/type === "/); // no type literals — icons and colours come from the manifests
    expect(src).toContain("minimapColorFor(");
    expect(src).toContain("mediaTypeOf(");
  });
});

describe("windowRows", () => {
  it("renders the visible band plus overscan between spacers that keep the scrollbar honest", () => {
    expect(ROW_H).toBe(24);
    expect(WINDOW_THRESHOLD).toBe(200);
    expect(windowRows(0, 0, 400)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0 });
    const top = windowRows(1000, 0, 480);
    expect(top.start).toBe(0);
    expect(top.end).toBe(20 + OVERSCAN * 2); // 480 / 24 = 20 rows + overscan both ways
    expect(top.padTop).toBe(0);
    expect(top.padBottom).toBe((1000 - top.end) * ROW_H);
    const mid = windowRows(1000, 24 * 500, 480);
    expect(mid.start).toBe(500 - OVERSCAN);
    expect(mid.end).toBe(500 - OVERSCAN + 20 + OVERSCAN * 2);
    expect(mid.padTop).toBe(mid.start * ROW_H);
    expect(mid.padTop + (mid.end - mid.start) * ROW_H + mid.padBottom).toBe(1000 * ROW_H); // the list keeps its full height
    const tail = windowRows(30, 24 * 29, 480);
    expect(tail.end).toBe(30);
    expect(tail.padBottom).toBe(0);
    expect(windowRows(10, -50, 100).start).toBe(0); // a negative scrollTop (overscroll) is clamped
  });

  it("scrollToRow moves the least it can: nothing when visible, the top edge when above, the bottom edge when below", () => {
    expect(scrollToRow(10, 0, 480)).toBe(0); // row 10 is already on screen
    expect(scrollToRow(2, 24 * 5, 480)).toBe(48); // above → its top
    expect(scrollToRow(100, 0, 480)).toBe(101 * 24 - 480); // below → its bottom against the viewport's bottom
  });
});

describe("highlightSegments", () => {
  it("marks every token occurrence case-insensitively, merges overlaps, and leaves a miss whole", () => {
    expect(highlightSegments("Sunset over the drone harbour", ["drone"])).toEqual([
      { text: "Sunset over the ", hit: false },
      { text: "drone", hit: true },
      { text: " harbour", hit: false },
    ]);
    expect(highlightSegments("Sunset over the drone harbour", ["SUN", "sunset"])).toEqual([
      { text: "Sunset", hit: true },
      { text: " over the drone harbour", hit: false },
    ]);
    expect(highlightSegments("aaa", ["a"]).filter((s) => s.hit).map((s) => s.text)).toEqual(["aaa"]); // adjacent hits merge
    expect(highlightSegments("nothing here", ["zzz"])).toEqual([{ text: "nothing here", hit: false }]);
    expect(highlightSegments("nothing here", [])).toEqual([{ text: "nothing here", hit: false }]);
    expect(highlightSegments("", ["a"])).toEqual([]);
  });
});
