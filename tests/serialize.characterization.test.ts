/**
 * Today's `serialize()` — the ONE shape every save, export and agent read
 * of the open canvas starts from — frozen before the canvas rebuild
 * changes it (rebuild step P02; tests only). What it does today:
 *   - eight keys, in this order: projectId, schemaVersion, id, name,
 *     viewport, nodes, edges, updatedAt; nothing of the undo history / rev;
 *   - the node and edge ARRAYS are the store's own (same references, no
 *     copy, no filtering): React Flow's transient keys — selected, dragging,
 *     resizing, measured, handles — ride along into the saved document;
 *   - schemaVersion is always the current SCHEMA_VERSION, whatever the loaded
 *     document said; updatedAt is the clock at the call;
 *   - with no canvas id it invents a fresh one per call and never stores it.
 * The rebuild (content-only rev, declared geometry) changes the transient
 * keys on purpose; that step updates the "transient keys" pins here in the
 * same commit.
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
    data: { name: "clip.mp4", kind: "video", status: "ready", path: "C:/clip.mp4", nested: { keep: [1, "two"] } },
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

describe("serialize() today", () => {
  it("eight keys in a fixed order; the store's own arrays and viewport (no copy); the current schema version; updatedAt = now", () => {
    const store = createCanvasStore();
    const doc = DOC();
    store.getState().loadDoc(doc);
    const out = store.getState().serialize();
    expect(Object.keys(out)).toEqual(["projectId", "schemaVersion", "id", "name", "viewport", "nodes", "edges", "updatedAt"]);
    expect(out.nodes).toBe(doc.nodes); // the same array the document was loaded with
    expect(out.edges).toBe(doc.edges);
    expect(out.viewport).toBe(doc.viewport);
    expect(out).toMatchObject({ projectId: "p-ser", schemaVersion: SCHEMA_VERSION, id: "c-ser", name: "Serialize me", updatedAt: Date.parse("2026-09-26T12:00:00Z") });
  });

  it("transient keys: selected / dragging / resizing / measured / handles on nodes and selected on edges are SAVED as they are", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    const out = store.getState().serialize();
    expect(out.nodes).toEqual(NODES()); // byte for byte, every transient key included
    expect(out.edges).toEqual(EDGES());
    const t1 = out.nodes.find((n) => n.id === "t1")!;
    expect(Object.keys(t1).sort()).toEqual(["data", "dragging", "height", "id", "measured", "position", "resizing", "selected", "type", "width", "zIndex"]);
    expect(out.nodes.find((n) => n.id === "a1")!.handles).toHaveLength(1);
    expect(out.edges[0].selected).toBe(true);
  });

  it("what React Flow writes lands in the next save: a selection, a measurement, a drag frame", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(DOC());
    store.getState().onNodesChange([{ type: "select", id: "a1", selected: true }]);
    store.getState().onNodesChange([{ type: "dimensions", id: "w1", dimensions: { width: 301, height: 199 } }]);
    store.getState().onNodesChange([{ type: "position", id: "t1", position: { x: 15, y: 25 }, dragging: true }]);
    const out = store.getState().serialize();
    expect(out.nodes.find((n) => n.id === "a1")!.selected).toBe(true);
    expect(out.nodes.find((n) => n.id === "w1")!.measured).toEqual({ width: 301, height: 199 });
    const t1 = out.nodes.find((n) => n.id === "t1")!;
    expect(t1.position).toEqual({ x: 15, y: 25 });
    expect(t1.dragging).toBe(true);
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
