/**
 * A hidden canvas tab keeps its size (rebuild step C8, data plane step 9).
 *
 * The canvas stays mounted under every other tab. It used to hide with
 * `display: none`, so every card's box went to 0 x 0 and came back on the
 * return: React Flow's ResizeObserver re-measured every mounted card and the
 * browser re-laid the whole canvas out before the first pan. Now `.view-host`
 * wraps the tab bodies and the hidden `.canvas-view` is positioned over it with
 * `visibility: hidden` - laid out, never painted, never hit - so the return
 * re-measures nothing. These greps pin that, plus the two things a laid-out
 * hidden canvas would otherwise get wrong: the strip under it keeps its box,
 * and the key router does not treat a surface on the hidden canvas as live.
 */
import { readFileSync } from "node:fs";
import type { NodeChange } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import { perf } from "../src/debug/perf";
import { onNodesChange } from "../src/canvas/flowHandlers";
import { rootShown } from "../src/shortcuts/router";

const APP = readFileSync("src/BrollCanvasApp.tsx", "utf8");
const CSS = readFileSync("src/styles.css", "utf8");
const STRIP = readFileSync("src/plugins/studio/CanvasTimelinePanel.tsx", "utf8");

/** the declaration block of one exact selector in styles.css */
function ruleOf(selector: string): string {
  const at = CSS.indexOf(`${selector} {`);
  expect(at, `styles.css has a "${selector}" rule`).toBeGreaterThanOrEqual(0);
  return CSS.slice(at, CSS.indexOf("}", at));
}

describe("the hidden canvas tab keeps its size", () => {
  it("BrollCanvasApp never hides the canvas with display:none", () => {
    const code = APP.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""); // the comments may say what never to do
    expect(code).not.toMatch(/display:\s*["']?none/);
    expect(code).not.toMatch(/style=\{view/);
  });

  it("the tab bodies sit in .view-host; the canvas view is hidden by a class, its tab strip inside it", () => {
    const host = APP.indexOf('className="view-host"');
    const view = APP.indexOf('"canvas-view is-hidden"');
    const tabs = APP.indexOf("<TabsBar />");
    const wrap = APP.indexOf('className="canvas-wrap"');
    const plugins = APP.indexOf("<PluginTabs />");
    expect(host, "a .view-host wrapper").toBeGreaterThan(0);
    expect(view, "the hidden canvas view is the class is-hidden").toBeGreaterThan(host);
    expect(tabs, "the canvas tab strip lives inside the canvas view").toBeGreaterThan(view);
    expect(wrap).toBeGreaterThan(tabs);
    expect(plugins, "the plugin tab renders inside .view-host too").toBeGreaterThan(wrap);
    // the tab strip is always mounted: a strip that came and went would resize the canvas under it
    expect(APP).not.toMatch(/&&\s*<TabsBar/);
  });

  it("styles.css hides the canvas view with visibility, keeps its box and never display:none", () => {
    const hidden = ruleOf(".canvas-view.is-hidden");
    expect(hidden).toMatch(/visibility:\s*hidden/);
    expect(hidden).toMatch(/pointer-events:\s*none/);
    expect(hidden).toMatch(/contain:\s*strict/);
    expect(hidden).toMatch(/position:\s*absolute/);
    expect(hidden).toMatch(/inset:\s*0/);
    // load-bearing: React Flow's cards carry an inline visibility:visible + pointer-events:all, so without it they
    // paint over and take clicks from the tab showing (the smoke's tabs:no-paint-through); C8 measured 0 re-measures
    expect(hidden).toMatch(/content-visibility:\s*hidden/);
    expect(hidden).not.toMatch(/display:\s*none/);
    const host = ruleOf(".view-host");
    expect(host).toMatch(/position:\s*relative/);
    expect(host).toMatch(/min-height:\s*0/);
    // no rule anywhere may display:none the canvas view or its wrap
    expect(CSS).not.toMatch(/\.canvas-(view|wrap)[^{]*\{[^}]*display:\s*none/);
  });

  it("the strip under the canvas keeps its box while another tab shows (the pane above it keeps its size)", () => {
    expect(STRIP).not.toMatch(/if \(!onCanvas\) return null/);
    expect(STRIP).toMatch(/if \(!onCanvas\) return <div className=\{`canvas-tl \$\{open \? "canvas-tl-open" : "canvas-tl-collapsed"\}`\}/);
  });

  it("onNodesChange counts React Flow's re-measures (the bench's tab-return probe)", () => {
    const before = perf.totals().rfDimensionChanges;
    onNodesChange([
      { type: "dimensions", id: "missing-a", dimensions: { width: 10, height: 10 } },
      { type: "dimensions", id: "missing-b", dimensions: { width: 10, height: 10 } },
      { type: "select", id: "missing-a", selected: false },
    ] as NodeChange[]);
    expect(perf.totals().rfDimensionChanges - before).toBe(2);
  });
});

describe("the key router: a root under visibility:hidden is not live", () => {
  it("asks checkVisibility for the visibility property too", () => {
    const checkVisibility = vi.fn((o?: { visibilityProperty?: boolean }) => !o?.visibilityProperty);
    expect(rootShown({ checkVisibility, offsetParent: {} })).toBe(false);
    expect(checkVisibility).toHaveBeenCalledWith({ checkVisibilityCSS: true, visibilityProperty: true });
    expect(rootShown({ checkVisibility: () => true, offsetParent: {} })).toBe(true);
  });

  it("without checkVisibility: no layout box = not live", () => {
    expect(rootShown({ offsetParent: null })).toBe(false);
  });
});
