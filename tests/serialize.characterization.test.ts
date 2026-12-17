/**
 * `serialize()` — the ONE shape every save, export and agent read of the
 * open canvas starts from (pinned by rebuild step P02; the transient-key pins
 * changed on purpose in step C3, SCHEMA_VERSION 11). What it does:
 *   - eight keys, in this order: projectId, schemaVersion, id, name,
 *     viewport, nodes, edges, updatedAt; nothing of the undo history / rev;
 *     a canvas drawn from a plan adds a ninth, derivedFrom (SCHEMA_VERSION
 *     15) — only when set;
 *   - the node and edge arrays are NEW arrays of `persistedNode` /
 *     `persistedEdge`: React Flow's transient keys — selected, dragging,
 *     resizing, measured, internals, positionAbsolute, handles on a node,
 *     selected on an edge — never reach the saved document; a node or edge
 *     that carries none is the store's own object (no copy for nothing);
 *   - schemaVersion is always the current SCHEMA_VERSION, whatever the loaded
 *     document said; updatedAt is the clock at the call;
 *   - with no canvas id it invents a fresh one per call and never stores it.
 */
import type { Edge, Node } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCanvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import "../src/canvas/nodeManifests";

const NODES = (): Node[] => [
  {
    id: "t1",
    type: "text",
    position: { x: 10, y: 20 },
    width: 220,
    height: 140,
    selected: true,
    dragging: false,
    resizing: false,
    measured: { width: 220, height: 141 },
    zIndex: 2,
    data: { text: "a note" },
  },
  {
    id: "a1",
    type: "asset",
    position: { x: 400, y: 0 },
    width: 272,
    height: 189,
    measured: { width: 272, height: 189 },
    handles: [{ id: "out", type: "source", position: "right" as never, x: 270, y: 90, width: 6, height: 6 }],
    // the probed pixel size: the media card's declared box (F2a) is 272x189 for a landscape clip, so the stored box round-trips
    data: { name: "clip.mp4", kind: "video", status: "ready", path: "C:/clip.mp4", width: 1920, height: 1080, nested: { keep: [1, "two"] } },
  },
  { id: "w1", type: "weather.card", position: { x: 0, y: 500 }, width: 300, height: 200, data: { anything: true } },
];
const EDGES = (): Edge[] => [
  { id: "e1", source: "t1", sourceHandle: "note-out", target: "a1", targetHandle: "note", type: "flow", selected: true, data: { kind: "note" } },
  { id: "e2", source: "a1", target: "w1", type: "flow", data: { kind: "ref", deletable: true, tone: "normal" } },
];
const DOC = (over: Partial<CanvasDoc> = {}): CanvasDoc => ({
  schemaVersion: 3,
  id: "c-ser",
  name: "Serialize me",
  projectId: "p-ser",
  viewport: { x: -40, y: 12, zoom: 0.75 },
  nodes: NODES(),
  edges: EDGES(),
  updatedAt: 5,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-26T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("serialize()", () => {
  it("eight keys in a fixed order; new node / edge arrays, the store's own objects where nothing is transient; the current schema version; updatedAt = now", () => {
    const store = createCanvasStore();
    const doc = DOC();
    store.getState().loadDoc(doc);
    const out = store.getState().serialize();
    expect(Object.keys(out)).toEqual(["projectId", "schemaVersion", "id", "name", "viewport", "nodes", "edges", "updatedAt"]);
    expect(out.nodes).not.toBe(doc.nodes); // C3: persistedNode per node
    expect(out.edges).not.toBe(doc.edges);
    expect(out.nodes[2]).toBe(doc.nodes[2]); // w1 carries no transient key: the same object
    expect(out.edges[1]).toBe(doc.edges[1]); // e2 is not selected: the same object
    expect(out.nodes[0]).not.toBe(doc.nodes[0]); // t1 had transient keys: a copy without them
    expect(out.viewport).toBe(doc.viewport);
    expect(out).toMatchObject({ projectId: "p-ser", schemaVersion: SCHEMA_VERSION, id: "c-ser", name: "Serialize me", updatedAt: Date.parse("2026-09-26T12:00:00Z") });
  });

  it("transient keys: selected / dragging / resizing / measured / handles on nodes and selected on edges are NEVER saved; every other key is (C3)", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    const out = store.getState().serialize();
    const TRANSIENT = ["selected", "dragging", "resizing", "measured", "internals", "positionAbsolute", "handles"];
    const expectedNodes = NODES().map((n) => Object.fromEntries(Object.entries(n).filter(([k]) => !TRANSIENT.includes(k))));
    expect(out.nodes).toEqual(expectedNodes); // byte for byte, minus the session keys
    expect(out.edges).toEqual(EDGES().map(({ selected: _s, ...e }) => e));
    const t1 = out.nodes.find((n) => n.id === "t1")!;
    expect(Object.keys(t1)).toEqual(["id", "type", "position", "width", "height", "zIndex", "data"]); // the order kept
    for (const n of out.nodes) for (const k of TRANSIENT) expect(k in n, `${n.id}.${k}`).toBe(false);
    for (const e of out.edges) expect("selected" in e, e.id).toBe(false);
  });

  it("what React Flow writes stays in the session: a selection, a measurement, a drag frame never reach the save; the store still has them", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    store.getState().onNodesChange([{ type: "select", id: "a1", selected: true }]);
    store.getState().onNodesChange([{ type: "dimensions", id: "w1", dimensions: { width: 301, height: 199 } }]);
    store.getState().onNodesChange([{ type: "position", id: "t1", position: { x: 15, y: 25 }, dragging: true }]);
    const out = store.getState().serialize();
    expect("selected" in out.nodes.find((n) => n.id === "a1")!).toBe(false);
    expect("measured" in out.nodes.find((n) => n.id === "w1")!).toBe(false);
    const t1 = out.nodes.find((n) => n.id === "t1")!;
    expect(t1.position).toEqual({ x: 15, y: 25 }); // the position is content (the save writes where the card is)
    expect("dragging" in t1).toBe(false);
    const live = store.getState().nodes;
    expect(live.find((n) => n.id === "a1")!.selected).toBe(true);
    expect(live.find((n) => n.id === "w1")!.measured).toEqual({ width: 301, height: 199 });
    expect(live.find((n) => n.id === "t1")!.dragging).toBe(true);
  });

  it("no undo history, no rev, no store-only fields; the viewport a pan wrote", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    store.getState().updateNodeData("t1", { text: "edited" });
    store.getState().setViewport({ x: 1, y: 2, zoom: 3 });
    const out = store.getState().serialize() as unknown as Record<string, unknown>;
    for (const k of ["past", "future", "rev"]) expect(k in out, k).toBe(false);
    expect(out.viewport).toEqual({ x: 1, y: 2, zoom: 3 });
    expect((out.nodes as Node[]).find((n) => n.id === "t1")!.data).toEqual({ text: "edited" });
  });

  it("an unknown node type (I20) and its edge pass through untouched", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    const out = store.getState().serialize();
    expect(out.nodes.find((n) => n.id === "w1")).toEqual({ id: "w1", type: "weather.card", position: { x: 0, y: 500 }, width: 300, height: 200, data: { anything: true } });
    expect(out.edges.find((e) => e.id === "e2")).toEqual(EDGES()[1]);
  });

  it("a round trip loadDoc(serialize()) -> serialize() is identical but for updatedAt", () => {
    const a = createCanvasStore();
    a.getState().loadDoc(DOC());
    const first = structuredClone(a.getState().serialize());
    vi.setSystemTime(new Date("2026-09-26T12:00:07Z"));
    const b = createCanvasStore();
    b.getState().loadDoc(structuredClone(first));
    const second = b.getState().serialize();
    expect({ ...second, updatedAt: 0 }).toEqual({ ...first, updatedAt: 0 });
    expect(second.updatedAt - first.updatedAt).toBe(7000);
  });

  it("a canvas drawn from a plan writes derivedFrom as a ninth key (only when set) and round-trips with it; a free canvas loaded after it has eight keys again", () => {
    const from = { planId: "plan_1", section: "H1", builtAt: 3 };
    const a = createCanvasStore();
    a.getState().loadDoc(DOC({ derivedFrom: from }));
    const first = structuredClone(a.getState().serialize());
    expect(Object.keys(first)).toEqual(["projectId", "schemaVersion", "id", "name", "viewport", "nodes", "edges", "updatedAt", "derivedFrom"]);
    expect(first.derivedFrom).toEqual(from);
    vi.setSystemTime(new Date("2026-09-26T12:00:07Z"));
    const b = createCanvasStore();
    b.getState().loadDoc(structuredClone(first));
    expect({ ...b.getState().serialize(), updatedAt: 0 }).toEqual({ ...first, updatedAt: 0 });
    b.getState().loadDoc(DOC());
    expect(Object.keys(b.getState().serialize())).toEqual(["projectId", "schemaVersion", "id", "name", "viewport", "nodes", "edges", "updatedAt"]);
  });

  it("no project: projectId is present and undefined (JSON drops it); no canvas id: a fresh 'canvas_' id per call, never stored", () => {
    const store = createCanvasStore();
    const out = store.getState().serialize();
    expect("projectId" in out).toBe(true);
    expect(out.projectId).toBeUndefined();
    expect(JSON.parse(JSON.stringify(out))).not.toHaveProperty("projectId");
    expect(out.id).toMatch(/^canvas_/);
    const again = store.getState().serialize();
    expect(again.id).toMatch(/^canvas_/);
    expect(again.id).not.toBe(out.id);
    expect(store.getState().id).toBeNull();
    expect(out).toMatchObject({ name: "Canvas 1", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } });
  });
});
