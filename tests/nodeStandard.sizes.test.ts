/**
 * createNode is the ONE writer of a declared node's geometry (node standard S3,
 * rebuild step N2): every store path that makes or changes a node of a type
 * with `ui.size` ends with width / height / measured = sizeFor(manifest, data)
 * and — on the shell — handles = handlesFor(portLayout(...)); a type with no
 * `ui.size` (every bundled type until its family moves onto the shell) is
 * left exactly as today. The family steps (F1..F5) add their creators to this
 * harness; the helpers here are the check they reuse.
 */
import type { Node } from "@xyflow/react";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createNode, handlesFor, rederiveChanged, rendersOnShell, withDataPatch, withGeometry } from "../src/canvas/createNode";
import { getNodeType, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { PORT, portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { armGeometryRenormalize, createCanvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { at, GEO_CARD, GEO_PIC, registerGeoTypes, unregisterGeoTypes } from "./fixtures/geometryTypes";

beforeAll(registerGeoTypes);
afterAll(unregisterGeoTypes);

/** The node standard's size check: a declared node's box is its manifest's, its measurement mirrors it, its handles are the port layout's. */
function expectDerived(n: Node): void {
  const m = getNodeType(n.type)!;
  const box = sizeFor(m, n.data)!;
  expect(box, `${n.type} declares ui.size`).not.toBeNull();
  expect([n.width, n.height], `${n.id} box`).toEqual([box.w, box.h]);
  expect(n.measured, `${n.id} measured`).toEqual({ width: box.w, height: box.h });
  if (rendersOnShell(m)) expect(n.handles, `${n.id} handles`).toEqual(handlesFor(portLayout(m, n.data, box)));
  else expect(n.handles, `${n.id} has no declared handles`).toBeUndefined();
}

const doc = (nodes: Node[]): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-sz", name: "Sizes", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 0 });
function store(nodes: Node[] = []) {
  const s = createCanvasStore();
  s.getState().loadDoc(doc(nodes));
  return { s, st: () => s.getState(), byId: (id: string) => s.getState().nodes.find((n) => n.id === id)! };
}

describe("createNode", () => {
  it("data = the manifest's defaults under the given data; the declared geometry; position copied", () => {
    const pos = { x: 5, y: 6 };
    const n = createNode("geo.card", pos, { prompt: "sky" });
    expect(n.type).toBe("geo.card");
    expect(n.data).toEqual({ prompt: "sky", mode: "a" });
    expect(n.position).toEqual(pos);
    expect(n.position).not.toBe(pos);
    expect(n.id).toMatch(/^card/);
    expectDerived(n);
  });

  it("opts: a fixed id, born selected", () => {
    const n = createNode("geo.card", { x: 0, y: 0 }, {}, { id: "fixed", selected: true });
    expect(n.id).toBe("fixed");
    expect(n.selected).toBe(true);
    expect("selected" in createNode("geo.card", { x: 0, y: 0 })).toBe(false);
  });

  it("an alias creates the canonical type (with its declared geometry); an undeclared type gets no geometry (React Flow measures it, as today)", () => {
    const g = createNode("imageGen", { x: 0, y: 0 });
    expect(g.type).toBe("flow.imageGen");
    expectDerived(g); // F3: the generators declare their 440x212 card
    expect([g.width, g.height]).toEqual([440, 212]);
    const p = createNode("geo.plain", { x: 0, y: 0 });
    expect([p.width, p.height, p.handles]).toEqual([undefined, undefined, undefined]);
  });

  it("an unregistered type is refused (NOT_FOUND)", () => {
    expect(() => createNode("weather.card", { x: 0, y: 0 })).toThrow(/No node type "weather.card"/);
  });

  it("each picture ratio lands in its bucket, a processing card in the pending box", () => {
    expectDerived(createNode("geo.pic", { x: 0, y: 0 }, { width: 1080, height: 1920 }));
    expect(createNode("geo.pic", { x: 0, y: 0 }, { width: 1080, height: 1920 }).width).toBe(172);
    expect(createNode("geo.pic", { x: 0, y: 0 }, { width: 1920, height: 1080 }).width).toBe(272);
    expect(createNode("geo.pic", { x: 0, y: 0 }).height).toBe(236);
  });
});

describe("handlesFor", () => {
  it("in → target, out → source; top / left / right; x, y = the port box's top-left; one PORT size", () => {
    const places = portLayout(GEO_CARD, {}, { w: 300, h: 160 });
    const hs = handlesFor(places);
    expect(hs).toHaveLength(places.length);
    hs.forEach((h, i) => {
      expect(h.id).toBe(places[i].id);
      expect(h.type).toBe(places[i].direction === "in" ? "target" : "source");
      expect(h.position).toBe(places[i].side);
      expect([h.x, h.y, h.width, h.height]).toEqual([places[i].x, places[i].y, PORT, PORT]);
    });
  });
});

describe("the store re-derives on every path", () => {
  it("updateNodeData touching a size field re-derives; any other patch keeps the geometry objects", () => {
    const { st, byId } = store([createNode("geo.pic", { x: 0, y: 0 }, {}, { id: "p" })]);
    expect(byId("p").height).toBe(236);
    st().updateNodeData("p", { width: 1920, height: 1080 });
    expectDerived(byId("p"));
    expect(byId("p").width).toBe(272);
    const measured = byId("p").measured;
    st().updateNodeData("p", { name: "renamed.mp4" });
    expect(byId("p").measured).toBe(measured);
    expect(byId("p").data.name).toBe("renamed.mp4");
  });

  it("mutate: an added node and a changed node are re-derived; an untouched node keeps its identity; no size is taken from the caller", () => {
    const { st, byId } = store([createNode("geo.pic", { x: 0, y: 0 }, {}, { id: "p" }), createNode("geo.card", { x: 0, y: 0 }, {}, { id: "c" })]);
    const card = byId("c");
    st().mutate((d) => {
      d.nodes = d.nodes.map((n) => (n.id === "p" ? { ...n, data: { ...n.data, width: 1080, height: 1920 } } : n));
      d.nodes.push({ ...createNode("geo.card", { x: 50, y: 50 }, {}, { id: "added" }), width: 999, height: 1 });
    });
    expectDerived(byId("p"));
    expect(byId("p").width).toBe(172);
    expectDerived(byId("added"));
    expect(byId("c")).toBe(card);
  });

  it("mutate: an undeclared type keeps what the caller wrote (today's creators are unchanged)", () => {
    const { st, byId } = store();
    st().mutate((d) => {
      d.nodes.push({ ...at("g", "geo.plain", {}), width: 380 });
    });
    expect(byId("g").width).toBe(380);
    expect(byId("g").measured).toBeUndefined();
  });

  it("a probe's background patch: the pixel size re-derives a declared box; an undeclared type keeps its size (F2a: the patch carries no size)", () => {
    const { st, byId } = store([createNode("geo.pic", { x: 0, y: 0 }, {}, { id: "p" }), { ...at("q", "geo.plain", {}), width: 170, height: 236 }]);
    st().applyNodePatches(new Map([["p", { data: { width: 1920, height: 1080 } }]]));
    expectDerived(byId("p"));
    expect(byId("p").width).toBe(272);
    st().applyNodePatches(new Map([["q", { data: { width: 1920, height: 1080 } }]]));
    expect([byId("q").width, byId("q").height]).toEqual([170, 236]);
  });

  it("duplicateSelected: clones carry the derived geometry", () => {
    const { st } = store([createNode("geo.card", { x: 0, y: 0 }, {}, { id: "c", selected: true })]);
    st().duplicateSelected();
    const clone = st().nodes.find((n) => n.id !== "c")!;
    expectDerived(clone);
  });

  it("withDataPatch is the same object shape as a plain data merge when no size field is touched", () => {
    const n = createNode("geo.card", { x: 0, y: 0 });
    const p = withDataPatch(n, { prompt: "x" });
    expect(p.data).toEqual({ ...n.data, prompt: "x" });
    expect(p.handles).toBe(n.handles);
  });

  it("rederiveChanged returns the input array when nothing needs it", () => {
    const prev = [createNode("geo.card", { x: 0, y: 0 })];
    const next = [...prev, at("u", "weather.card", {})];
    expect(rederiveChanged(prev, next)).toBe(next);
  });

  it("the bundled creators are derived: the generator (F3), the text note (F1) and the media card (F2a)", () => {
    const { st, byId } = store();
    const g = st().addGenNode("flow.imageGen", { x: 0, y: 0 });
    expectDerived(byId(g)); // every generator creator: tests/nodeStandard.sizes.gen.test.ts
    expect([byId(g).width, byId(g).height]).toEqual([440, 212]);
    const t = st().addTextNode({ x: 400, y: 0 });
    expectDerived(byId(t)); // every text creator: tests/nodeStandard.sizes.text.test.ts
    expect([byId(t).width, byId(t).height]).toEqual([220, 72]);
    const [{ nodeId }] = st().addAssetPlaceholders([{ path: "C:/a.mp4", name: "a.mp4" } as never], { x: 0, y: 400 });
    expectDerived(byId(nodeId)); // every media card creator: tests/nodeStandard.sizes.media.test.ts
    expect([byId(nodeId).width, byId(nodeId).height]).toEqual([170, 236]);
  });
});

describe("a type (re)registered while the canvas is open re-derives as a background patch", () => {
  let dispose: (() => void) | null = null;
  afterEach(() => {
    dispose?.();
    dispose = null;
    unregisterNodeType("geo.late");
  });

  it("an unknown card becomes a declared one, with no undo snapshot; switching the type off leaves it as it is", () => {
    const { s, st, byId } = store([{ ...at("late", "geo.late", { width: 1920, height: 1080 }), width: 50, height: 50 }]);
    dispose = armGeometryRenormalize(s);
    const before = byId("late");
    const past = st().past.length;
    registerNodeType({ ...GEO_PIC, id: "geo.late" });
    expectDerived(byId("late"));
    expect(st().past.length).toBe(past);
    expect(byId("late").data).toBe(before.data);
    const after = byId("late");
    unregisterNodeType("geo.late");
    expect(byId("late")).toBe(after);
  });

  it("a SHELL type switched off: its nodes drop the declared handles + measured (React Flow re-reads node.handles on every change), keep data and box, no snapshot", () => {
    registerNodeType({ ...GEO_CARD, id: "geo.late" });
    const { s, st, byId } = store([createNode("geo.late", { x: 0, y: 0 }, { prompt: "p" }, { id: "late" })]);
    dispose = armGeometryRenormalize(s);
    const before = byId("late");
    expect(before.handles).toBeDefined();
    const past = st().past.length;
    unregisterNodeType("geo.late");
    const after = byId("late");
    expect("handles" in after).toBe(false);
    expect("measured" in after).toBe(false);
    expect(after.data).toBe(before.data);
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    expect(st().past.length).toBe(past);
    // idempotent: nothing left to drop
    expect(withGeometry(after)).toBe(after);
  });

  it("undo / redo re-derive a snapshot taken before a type declared its size", () => {
    const { st, byId } = store([{ ...at("late", "geo.late", { width: 1920, height: 1080 }), width: 50, height: 50 }]);
    st().mutate((d) => {
      d.nodes = d.nodes.map((n) => ({ ...n, position: { x: 99, y: 99 } }));
    });
    registerNodeType({ ...GEO_PIC, id: "geo.late" });
    st().undo();
    expectDerived(byId("late"));
    expect(byId("late").position).toEqual({ x: 10, y: 20 });
    st().redo();
    expectDerived(byId("late"));
    expect(byId("late").position).toEqual({ x: 99, y: 99 });
  });

  it("nothing moved → no write", () => {
    const { s } = store([createNode("geo.card", { x: 0, y: 0 })]);
    dispose = armGeometryRenormalize(s);
    let writes = 0;
    s.subscribe(() => writes++);
    registerNodeType({ ...GEO_PIC, id: "geo.late" });
    expect(writes).toBe(0);
  });
});

describe("grep: only createNode.ts writes React Flow's derived geometry", () => {
  it("no other src file writes `measured: {`, `handles: [` / `handles: handlesFor` or assigns `.measured` / `.handles`", () => {
    const files = import.meta.glob("../src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const WRITES = [/\bmeasured\s*:\s*\{/, /\bhandles\s*:\s*(\[|handlesFor\b)/, /\.(measured|handles)\s*=[^=]/];
    const offenders: string[] = [];
    for (const [path, src] of Object.entries(files)) {
      if (path.endsWith("/canvas/createNode.ts")) continue;
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const re of WRITES) if (re.test(code)) offenders.push(`${path} ${re}`);
    }
    expect(offenders).toEqual([]);
    expect(Object.keys(files).length).toBeGreaterThan(100);
  });

  it("the store's load / save / patch paths go through the factory", () => {
    const src = readFileSync("src/state/canvasStore.ts", "utf8");
    expect(src).toMatch(/normalizeNodes\(doc\.nodes\)/);
    expect(src).toMatch(/nodes\.map\(stripDerived\)/);
    expect(src).toMatch(/withDataPatch\(n, patch\)/);
    expect(src).toMatch(/rederiveChanged\(before, out\.nodes\)/);
  });
});
