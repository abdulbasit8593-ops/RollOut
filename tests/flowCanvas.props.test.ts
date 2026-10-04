/**
 * React Flow gets stable props only (rebuild step C1, data plane R1).
 *
 * A prop React Flow sees change is work: it re-runs its store updaters and
 * re-renders its wrappers. So every <ReactFlow> prop is a module constant, a
 * module handler that reads the stores at call time, or the one tool-props
 * object FlowCanvas memoises on [tool, spaceHeld]; only nodes / edges /
 * nodeTypes change, and only when they really do.
 *
 * Also pinned here: the three behaviour fixes of the step (a card never takes
 * focus, Space has one owner, the dashed group box only around more than one card),
 * and the renderer switch (step R): only the cards in view are mounted, and
 * nothing measures, re-measures or remaps — declared boxes and handles draw
 * every edge on the first frame.
 */
import { readFileSync } from "node:fs";
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { NO_EDGES, PAN_BUTTONS, RF_STATIC, toolProps, zoomToolActive } from "../src/canvas/flowProps";
import * as handlers from "../src/canvas/flowHandlers";
import { canvasStore } from "../src/state/canvasStore";

const FLOW = readFileSync("src/canvas/FlowCanvas.tsx", "utf8");

/** the whole <ReactFlow …>…</ReactFlow> element of FlowCanvas.tsx */
function reactFlowElement(src: string): string {
  const end = src.indexOf("</ReactFlow>");
  const start = src.lastIndexOf("<ReactFlow ", end); // the element itself, not a mention in a comment
  expect(start, "FlowCanvas renders <ReactFlow>").toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end + "</ReactFlow>".length);
}

/** the opening tag only: from "<ReactFlow" to the first ">" outside a {…} expression */
function openingTag(el: string): string {
  let depth = 0;
  for (let i = 0; i < el.length; i++) {
    const c = el[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return el.slice(0, i + 1);
  }
  throw new Error("unterminated <ReactFlow> tag");
}

describe("the <ReactFlow> element (grep gate)", () => {
  const el = reactFlowElement(FLOW);
  const tag = openingTag(el);

  it("holds no inline arrow, object literal or array literal", () => {
    expect(el).not.toContain("=>");
    expect(el).not.toContain("={{");
    expect(el).not.toContain("={[");
  });

  it("passes nodes / edges / nodeTypes and the two spreads — nothing else", () => {
    const attrs = [...tag.matchAll(/\s([A-Za-z-]+)=\{/g)].map((m) => m[1]).sort();
    expect(attrs).toEqual(["edges", "nodeTypes", "nodes"]);
    const spreads = [...tag.matchAll(/\{\.\.\.([A-Za-z_]+)\}/g)].map((m) => m[1]);
    expect(spreads).toEqual(["RF_STATIC", "rf"]);
    // nothing else between the tag name and ">" (no bare boolean props either)
    const rest = tag
      .replace(/^<ReactFlow/, "")
      .replace(/\s[A-Za-z-]+=\{[^}]*\}/g, "")
      .replace(/\{\.\.\.[A-Za-z_]+\}/g, "")
      .replace(/>$/, "");
    expect(rest.trim()).toBe("");
  });

  it("the tool props are memoised on [tool, spaceHeld]", () => {
    expect(FLOW).toMatch(/const rf = useMemo\(\(\) => toolProps\(tool, spaceHeld\), \[tool, spaceHeld\]\);/);
  });

  it("FlowCanvas no longer builds menus or handlers inline", () => {
    expect(FLOW).not.toMatch(/openCtxMenu|onNodeContextMenu =|const onNodeClick/);
    expect(FLOW).not.toMatch(/function (audioItems|gradeItems|batchItems|PromptAppendModal|ZoomControls)\b/);
  });
});

describe("RF_STATIC (module constants and module handlers)", () => {
  it("is a frozen module constant", () => {
    expect(Object.isFrozen(RF_STATIC)).toBe(true);
    const src = readFileSync("src/canvas/flowProps.ts", "utf8");
    expect(src).toMatch(/^export const RF_STATIC\b/m);
  });

  it("every handler in it is an exported module function of flowHandlers.ts", () => {
    const exported = new Set(Object.values(handlers));
    const fns = Object.entries(RF_STATIC).filter(([, v]) => typeof v === "function");
    expect(fns.length).toBeGreaterThanOrEqual(20);
    for (const [k, v] of fns) expect(exported.has(v as never), k).toBe(true);
  });

  it("a card never takes focus (the focus rule hid the selection ring); Space has one owner (the keymap); Delete is the keymap's", () => {
    expect(RF_STATIC.nodesFocusable).toBe(false);
    expect(RF_STATIC.panActivationKeyCode).toBeNull();
    expect(RF_STATIC.deleteKeyCode).toBeNull();
    expect(RF_STATIC.disableKeyboardA11y).toBe(true);
    expect(RF_STATIC.onSelectionEnd).toBe(handlers.onSelectionEnd);
  });

  it("Shift adds to the selection and is NOT React Flow's rubber-band key (a Shift press on a card that moved a pixel cleared the selection)", () => {
    expect(RF_STATIC.multiSelectionKeyCode).toBe("Shift");
    expect(RF_STATIC.selectionKeyCode).toBeNull();
  });
});

describe("toolProps", () => {
  it("select: the left button box-selects, middle / right pan; the same PAN_BUTTONS array every time", () => {
    const a = toolProps("select", false);
    expect(a).toEqual({ className: "", panOnDrag: [1, 2], selectionOnDrag: true, nodesDraggable: true });
    expect(a.panOnDrag).toBe(PAN_BUTTONS);
    expect(toolProps("select", false).panOnDrag).toBe(a.panOnDrag);
  });
  it("hand (or a held Space) pans with the left button; zoom hands the pointer to its overlay", () => {
    expect(toolProps("hand", false)).toEqual({ className: "tool-hand", panOnDrag: true, selectionOnDrag: false, nodesDraggable: false });
    expect(toolProps("select", true)).toEqual({ className: "tool-hand", panOnDrag: true, selectionOnDrag: false, nodesDraggable: false });
    expect(toolProps("zoom", false)).toEqual({ className: "tool-zoom", panOnDrag: [1, 2], selectionOnDrag: false, nodesDraggable: false });
    expect(toolProps("zoom", true).className).toBe("tool-hand"); // Space wins over the zoom tool
    expect(zoomToolActive("zoom", false)).toBe(true);
    expect(zoomToolActive("zoom", true)).toBe(false);
  });
});

describe("the dashed group box: only around more than one selected card", () => {
  const load = (selected: number) => {
    const nodes = [0, 1, 2].map((i) => ({ id: `n${i}`, type: "text", position: { x: i * 300, y: 0 }, data: { text: "" }, selected: i < selected }) as Node);
    canvasStore.getState().mutate(() => ({ nodes, edges: [] }), { snapshot: false });
  };

  it("correctSelectionBox writes count > 1 into React Flow's store", () => {
    const writes: boolean[] = [];
    const off = handlers.bindFlowStore({ setState: (p) => void writes.push(p.nodesSelectionActive) });
    for (const k of [0, 1, 2, 3]) {
      load(k);
      handlers.correctSelectionBox();
    }
    off();
    handlers.correctSelectionBox(); // unbound: writes nothing
    expect(writes).toEqual([false, false, true, true]);
  });

  it("onSelectionEnd corrects AFTER React Flow turns the box on for any boxed selection (a microtask later)", async () => {
    let active = false;
    const off = handlers.bindFlowStore({ setState: (p) => void (active = p.nodesSelectionActive) });
    load(1);
    handlers.onSelectionEnd();
    active = true; // what React Flow's pane does right after calling onSelectionEnd: nodesSelectionActive = (boxed > 0)
    await Promise.resolve();
    expect(active).toBe(false);
    load(2);
    handlers.onSelectionEnd();
    await Promise.resolve();
    expect(active).toBe(true);
    off();
  });
});

describe("the renderer switch (step R): culled cards, nothing measured", () => {
  const SRC = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
  const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

  it("below the LOD threshold React Flow gets no arrows (NO_EDGES, one module constant), read from the published level", () => {
    expect(NO_EDGES).toEqual([]);
    const flow = code(FLOW);
    expect(flow).toMatch(/const lowLod = useCanvasLod\(\) === "low";/);
    expect(flow).toMatch(/const shownEdges = lowLod \? NO_EDGES : edges;/);
    expect(reactFlowElement(FLOW)).toContain("edges={shownEdges}");
  });

  it("React Flow mounts only the cards and arrows in view (a module constant, never an attribute)", () => {
    expect(RF_STATIC.onlyRenderVisibleElements).toBe(true);
    expect(reactFlowElement(FLOW)).not.toContain("onlyRenderVisibleElements");
  });

  it("FlowCanvas neither re-measures cards nor remaps edges (the ARROWS rule is retired), and the LOD is no React context", () => {
    const flow = code(FLOW);
    expect(flow).not.toMatch(/refreshEdges\(|measuredCount|useMeasuredCount|updateNodeInternals|LodProvider|LodContext/);
  });

  it("no source re-measures a card or remaps the edges; the retired modules are gone", () => {
    for (const [file, src] of Object.entries(SRC)) {
      const c = code(src);
      expect(c, file).not.toMatch(/\buseUpdateNodeInternals\b|\bupdateNodeInternals\(|\brefreshEdges\b|\bsubscribeMeasured\b|\buseMeasuredCount\b/);
    }
    for (const f of ["/src/canvas/LodContext.tsx", "/src/canvas/stackInfo.ts", "/src/canvas/nodes/noteBits.tsx"]) expect(Object.keys(SRC), f).not.toContain(f);
    expect(Object.keys(SRC)).toContain("/src/canvas/FlowCanvas.tsx"); // the glob sees the tree
  });

  it("the selection ring is the shell's ::after alone: no outline ring on React Flow's node", () => {
    const css = readFileSync("src/styles.css", "utf8"); // vite empties a CSS ?raw import under vitest: read the file
    expect(css).not.toMatch(/\.react-flow__node\.selected[^{]*\{[^}]*outline/);
    expect(css).toMatch(/\.react-flow__node\.selected > \.ns::after \{/);
    // no PERMANENT will-change on the viewport: only the moving hint's class carries one (tests/movingHint.test.ts)
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of plain.matchAll(/([^{}]*\.react-flow__viewport[^{]*)\{[^}]*will-change/g)) expect(m[1].trim()).toBe(".react-flow.is-moving .react-flow__viewport");
    expect(css).toMatch(/\.react-flow\.lod-low \.react-flow__background \{ display: none; \}/);
  });
});
