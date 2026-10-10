/**
 * `rev` counts CONTENT only (rebuild step C3, data plane R4): the matrix of what moves it and what never does,
 * the pure contentDiff underneath, and serialize() never saving React Flow's session keys.
 */
import { readFileSync } from "node:fs";
import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { createCanvasStore } from "../src/state/canvasStore";
import { commitContent, contentDiff, persistedEdge, persistedNode, sameEdgeContent, sameNodeContent, TRANSIENT_EDGE_KEYS, TRANSIENT_NODE_KEYS } from "../src/state/contentRev";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import "../src/canvas/nodeManifests";

const text = (id: string, x = 0, y = 0, over: Partial<Node> = {}): Node => ({ id, type: "text", position: { x, y }, data: { text: id }, ...over });
const link = (id: string, source: string, target: string): Edge => ({ id, source, target, type: "flow", data: { kind: "link", deletable: true, tone: "normal" } });
const DOC = (): CanvasDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id: "c-rev",
  name: "Rev",
  projectId: "p",
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [text("a"), { id: "b", type: "flow.imageGen", position: { x: 300, y: 0 }, data: { prompt: "" } }, { id: "c", type: "asset", position: { x: 600, y: 0 }, width: 220, height: 140, data: { kind: "image", status: "processing", name: "c.png", path: "C:/c.png" } }],
  edges: [link("e1", "a", "b"), link("e2", "b", "c")],
  updatedAt: 0,
});

function fresh() {
  const store = createCanvasStore();
  store.getState().loadDoc(DOC());
  const st = () => store.getState();
  return { store, st };
}

describe("rev never moves for session state", () => {
  it("loadDoc sets rev 0, and a following measurement keeps it 0", () => {
    const { st } = fresh();
    expect(st().rev).toBe(0);
    st().onNodesChange([{ type: "dimensions", id: "a", dimensions: { width: 220, height: 141 } }]);
    expect(st().rev).toBe(0);
    expect(st().nodes[0].measured).toEqual({ width: 220, height: 141 }); // the store still has it
  });

  const cases: [string, (st: () => ReturnType<ReturnType<typeof createCanvasStore>["getState"]>) => void][] = [
    ["a node select / deselect", (st) => {
      st().onNodesChange([{ type: "select", id: "a", selected: true }]);
      st().onNodesChange([{ type: "select", id: "a", selected: false }]);
    }],
    ["an edge select", (st) => st().onEdgesChange([{ type: "select", id: "e1", selected: true }])],
    ["React Flow 'dimensions' changes for every card", (st) =>
      st().onNodesChange(st().nodes.map((n) => ({ type: "dimensions" as const, id: n.id, dimensions: { width: 100, height: 50 } })))],
    ["drag frames (dragging: true)", (st) => {
      for (let i = 1; i <= 30; i++) st().onNodesChange([{ type: "position", id: "a", position: { x: i, y: i }, dragging: true }]);
    }],
    ["a drag that ends where it started", (st) => {
      st().onNodesChange([{ type: "position", id: "a", position: { x: 40, y: 40 }, dragging: true }]);
      st().onNodesChange([{ type: "position", id: "a", position: { x: 0, y: 0 }, dragging: false }]);
    }],
    ["a viewport move", (st) => st().setViewport({ x: 10, y: 20, zoom: 0.5 })],
    ["an edge remap through mutate", (st) => st().mutate((d) => ({ nodes: d.nodes, edges: d.edges.map((e) => ({ ...e })) }), { snapshot: false })],
    ["selectAll / clearSelection", (st) => {
      st().selectAll();
      st().clearSelection();
    }],
    ["a snapshot", (st) => st().snapshot()],
    ["an undo / redo with nothing to undo", (st) => {
      st().undo();
      st().redo();
    }],
    ["a node copy with equal content", (st) => st().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, position: { ...n.position } })), edges: d.edges }), { snapshot: false })],
    ["commitDrag when nothing is dragging", (st) => st().commitDrag()],
    ["a rename to the same name", (st) => st().rename("  Rev ")],
  ];
  for (const [name, act] of cases) {
    it(name, () => {
      const { st } = fresh();
      act(st);
      expect(st().rev).toBe(0);
    });
  }
});

describe("rev moves exactly once per content write", () => {
  const cases: [string, (st: () => ReturnType<ReturnType<typeof createCanvasStore>["getState"]>) => void][] = [
    ["an add (a text note)", (st) => st().addTextNode({ x: 900, y: 900 })],
    ["an add (a generator)", (st) => st().addGenNode("imageGen", { x: 900, y: 900 })],
    ["an add (dropped files, one write for all)", (st) => st().addAssetPlaceholders([{ path: "C:/a.mp4", name: "a.mp4" }, { path: "C:/b.png", name: "b.png" }] as never, { x: 0, y: 900 })],
    ["a connection", (st) => st().onConnect({ source: "c", target: "b", sourceHandle: "out", targetHandle: "ref" })],
    ["a remove (deleteSelected)", (st) => {
      st().onNodesChange([{ type: "select", id: "b", selected: true }]);
      st().deleteSelected();
    }],
    ["a reorder", (st) => st().mutate((d) => ({ nodes: [...d.nodes].reverse(), edges: d.edges }))],
    ["a drag END (30 frames, then dragging: false at a new position)", (st) => {
      for (let i = 1; i <= 30; i++) st().onNodesChange([{ type: "position", id: "a", position: { x: i, y: i }, dragging: true }]);
      st().onNodesChange([{ type: "position", id: "a", position: { x: 30, y: 30 }, dragging: false }]);
    }],
    ["a lost pointer: commitDrag releases the dragged card", (st) => {
      st().onNodesChange([{ type: "position", id: "a", position: { x: 5, y: 5 }, dragging: true }]);
      st().commitDrag();
    }],
    ["a data change (updateNodeData)", (st) => st().updateNodeData("a", { text: "typed" })],
    ["a data change riding with a selection flip in one write", (st) =>
      st().mutate((d) => ({ nodes: d.nodes.map((n) => (n.id === "a" ? { ...n, selected: true, data: { text: "x" } } : { ...n, selected: false })), edges: d.edges }), { snapshot: false })],
    ["a resize (dimensions with setAttributes writes width / height)", (st) =>
      st().onNodesChange([{ type: "dimensions", id: "c", dimensions: { width: 300, height: 200 }, setAttributes: true }])],
    ["a probe's facts (a background patch: pixel size, needsProbe deleted; the box re-derives)", (st) => st().applyNodePatches(new Map([["c", { data: { width: 1920, height: 1080, needsProbe: undefined } }]]))],
    ["a prompt commit", (st) => st().commitPrompt("a", "a new prompt")],
    ["a rename", (st) => st().rename("Renamed")],
    ["an edge removal", (st) => st().onEdgesChange([{ type: "remove", id: "e2" }])],
    ["duplicateSelected", (st) => {
      st().onNodesChange([{ type: "select", id: "a", selected: true }]);
      st().duplicateSelected();
    }],
  ];
  for (const [name, act] of cases) {
    it(name, () => {
      const { st } = fresh();
      act(st);
      expect(st().rev).toBe(1);
    });
  }

  it("undo and redo each bump once", () => {
    const { st } = fresh();
    st().addTextNode({ x: 900, y: 900 });
    expect(st().rev).toBe(1);
    st().undo();
    expect(st().rev).toBe(2);
    st().redo();
    expect(st().rev).toBe(3);
  });

  it("a write from outside the actions (canvasStore.setState) derives rev too; an explicit rev is a new baseline", () => {
    const { store, st } = fresh();
    store.setState({ nodes: st().nodes.map((n) => ({ ...n, selected: true })) });
    expect(st().rev).toBe(0);
    store.setState({ nodes: [...st().nodes, text("z", 50, 50)] });
    expect(st().rev).toBe(1);
    store.setState({ rev: 0, nodes: [text("only")] }); // a baseline: the content it names is committed
    expect(st().rev).toBe(0);
    store.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, measured: { width: 1, height: 1 } })) }));
    expect(st().rev).toBe(0);
  });

  it("reset() is a baseline too: rev 0, and the next add bumps once", () => {
    const { st } = fresh();
    st().addTextNode({ x: 1, y: 1 });
    st().reset();
    expect(st().rev).toBe(0);
    st().addTextNode({ x: 1, y: 1 });
    expect(st().rev).toBe(1);
  });

  it("a drag's frames and a data write in between: the data write bumps, the frames do not, the end bumps once more", () => {
    const { st } = fresh();
    st().onNodesChange([{ type: "position", id: "a", position: { x: 1, y: 1 }, dragging: true }]);
    st().updateNodeData("b", { text: "meanwhile" });
    expect(st().rev).toBe(1);
    st().onNodesChange([{ type: "position", id: "a", position: { x: 2, y: 2 }, dragging: true }]);
    expect(st().rev).toBe(1);
    st().onNodesChange([{ type: "position", id: "a", position: { x: 2, y: 2 }, dragging: false }]);
    expect(st().rev).toBe(2);
  });
});

describe("the viewport", () => {
  it("an equal view (a NEW object with the same x / y / zoom) is no write at all; a moved view is a write without a rev", () => {
    const { store, st } = fresh();
    let writes = 0;
    const off = store.subscribe(() => writes++);
    st().setViewport({ ...st().viewport });
    expect(writes).toBe(0);
    st().setViewport({ x: 5, y: 0, zoom: 1 });
    expect(writes).toBe(1);
    expect(st().rev).toBe(0);
    off();
  });
});

describe("serialize() never saves session state", () => {
  it("no selected / dragging / resizing / measured / handles / internals / positionAbsolute on a node, no selected on an edge", () => {
    const { st } = fresh();
    st().selectAll();
    st().onNodesChange(st().nodes.map((n) => ({ type: "dimensions" as const, id: n.id, dimensions: { width: 10, height: 10 } })));
    st().onNodesChange([{ type: "position", id: "b", position: { x: 9, y: 9 }, dragging: true }]);
    const out = st().serialize();
    for (const n of out.nodes) for (const k of TRANSIENT_NODE_KEYS) expect(k in n, `${n.id}.${k}`).toBe(false);
    for (const e of out.edges) for (const k of TRANSIENT_EDGE_KEYS) expect(k in e, `${e.id}.${k}`).toBe(false);
    expect(out.nodes.find((n) => n.id === "b")!.position).toEqual({ x: 9, y: 9 });
  });

  it("the grep gate: no action bumps rev by hand (no `rev: <x>.rev + 1` in canvasStore.ts)", () => {
    const src = readFileSync("src/state/canvasStore.ts", "utf8");
    expect(src.match(/rev:\s*\w+\.rev\s*\+\s*1/g)).toBeNull();
  });
});

describe("contentRev (pure)", () => {
  it("sameNodeContent ignores the transient keys, compares position by value and every other key by identity", () => {
    const a = text("a", 1, 2);
    expect(sameNodeContent(a, { ...a, position: { x: 1, y: 2 }, selected: true, measured: { width: 1, height: 1 }, dragging: false })).toBe(true);
    expect(sameNodeContent(a, { ...a, position: { x: 1, y: 3 } })).toBe(false);
    expect(sameNodeContent(a, { ...a, data: { ...a.data } })).toBe(false); // data by identity
    expect(sameNodeContent(a, { ...a, width: 10 })).toBe(false);
    expect(sameNodeContent(a, { ...a, zIndex: undefined })).toBe(true); // an undefined key = an absent key
    const e = link("e", "a", "b");
    expect(sameEdgeContent(e, { ...e, selected: true })).toBe(true);
    expect(sameEdgeContent(e, { ...e, targetHandle: "in" })).toBe(false);
  });

  it("persistedNode / persistedEdge drop only the transient keys, keep the order, and keep identity when there are none", () => {
    const n = text("n", 0, 0, { selected: true, measured: { width: 1, height: 2 }, width: 5 });
    expect(Object.keys(persistedNode(n))).toEqual(["id", "type", "position", "data", "width"]);
    const clean = text("m");
    expect(persistedNode(clean)).toBe(clean);
    const e = { ...link("e", "a", "b"), selected: false };
    expect("selected" in persistedEdge(e)).toBe(false);
    const ce = link("f", "a", "b");
    expect(persistedEdge(ce)).toBe(ce);
  });

  it("contentDiff reports what moved and advances the baseline", () => {
    const nodes = [text("a"), text("b"), text("c")];
    const edges = [link("e1", "a", "b")];
    const committed = commitContent({ nodes, edges, name: "n" });
    // a data change on b, c removed, d added; the edge list remapped with equal content
    const next = [nodes[0], { ...nodes[1], data: { text: "B" } }, text("d")];
    const d = contentDiff(committed, { nodes: next, edges: edges.map((e) => ({ ...e })), name: "n" });
    expect(d).toMatchObject({ changed: true, dirtyNodeIds: ["b", "d"], removedNodeIds: ["c"], orderChanged: true, edgesChanged: false, headerChanged: false });
    // the same content again: nothing
    expect(contentDiff(committed, { nodes: [...next], edges: [...committed.edges], name: "n" }).changed).toBe(false);
    // a header change alone
    expect(contentDiff(committed, { nodes: next, edges: committed.edges, name: "m" })).toMatchObject({ changed: true, headerChanged: true, dirtyNodeIds: [] });
    // a new edge
    expect(contentDiff(committed, { nodes: next, edges: [...committed.edges, link("e2", "a", "d")], name: "m" }).edgesChanged).toBe(true);
  });
});
