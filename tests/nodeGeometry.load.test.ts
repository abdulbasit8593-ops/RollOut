/**
 * Declared geometry at load (node standard S3, rebuild step N2): `loadDoc`
 * stores `normalizeNodes(doc.nodes)` in ONE write at rev 0; a DECLARED type
 * gets width / height / measured (and, on the shell, handles) from its
 * manifest; an undeclared or unknown type is untouched byte for byte (I20);
 * `node.data` is never touched; `serialize()` saves no measured and no
 * handles; normalizeNodes is idempotent. Plus the React Flow 12.11 fact the
 * in-memory `measured` mirror relies on: with measured equal to the DOM box
 * and declared handles, `updateNodeInternals` does nothing.
 */
import type { Edge, Node } from "@xyflow/react";
import { adoptUserNodes, updateNodeInternals } from "@xyflow/system";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handlesFor, normalizeNodes, stripDerived, withGeometry } from "../src/canvas/createNode";
import { portLayout, sizeFor } from "../src/kernel/registry/nodeGeometry";
import { createCanvasStore } from "../src/state/canvasStore";
import { persistedNode } from "../src/state/contentRev";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { at, GEO_CARD, GEO_PIC, registerGeoTypes, unregisterGeoTypes } from "./fixtures/geometryTypes";

beforeAll(registerGeoTypes);
afterAll(unregisterGeoTypes);

const NODES = (): Node[] => [
  // a fixed card saved with a stale size and React Flow's old measurement
  at("card", "geo.card", { prompt: "hi", mode: "a" }, { width: 380, height: 99, measured: { width: 380, height: 300 } }),
  // a picture card of a 1920x1080 clip saved at the portrait size
  at("pic", "geo.pic", { width: 1920, height: 1080, name: "clip.mp4" }, { width: 172, height: 330 }),
  // a picture card still processing (no pixel size): the pending box
  at("pending", "geo.pic", { name: "new.mp4" }),
  // auto: the stored height is the content (kept inside [72, 480]); too tall is clamped; none = minH
  at("note", "geo.note", { text: "a note" }, { height: 140 }),
  at("tall", "geo.note", { text: "a long note" }, { height: 900 }),
  at("fresh", "geo.note", { text: "" }),
  // a registered type with no ui.size (every bundled type today): untouched
  at("plain", "geo.plain", { anything: 1 }, { width: 222, height: 111 }),
  // a type nobody registered (a plugin switched off, I20): untouched byte for byte
  at("unknown", "weather.card", { city: "Lahore", temps: [31, 29] }, { width: 300, height: 200, zIndex: 0 }),
];
const EDGES = (): Edge[] => [{ id: "e1", source: "pic", target: "card", targetHandle: "in", type: "flow", data: { kind: "ref", deletable: true, tone: "normal" } }];
const DOC = (nodes = NODES()): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-geo", name: "Geo", projectId: "p", viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: EDGES(), updatedAt: 0 });

function loaded(doc = DOC()) {
  const store = createCanvasStore();
  let writes = 0;
  store.subscribe(() => writes++);
  store.getState().loadDoc(doc);
  const byId = (id: string) => store.getState().nodes.find((n) => n.id === id)!;
  return { store, doc, byId, writes: () => writes };
}

describe("loadDoc derives the declared geometry (one write, rev 0)", () => {
  it("is ONE store write at rev 0", () => {
    const { store, writes } = loaded();
    expect(writes()).toBe(1);
    expect(store.getState().rev).toBe(0);
  });

  it("a fixed card on the shell: the manifest's box, measured = the same box, handles = handlesFor(portLayout)", () => {
    const { byId } = loaded();
    const n = byId("card");
    expect([n.width, n.height]).toEqual([300, 160]);
    expect(n.measured).toEqual({ width: 300, height: 160 });
    expect(n.handles).toEqual(handlesFor(portLayout(GEO_CARD, n.data, { w: 300, h: 160 })));
    expect(n.handles!.map((h) => `${h.id}:${h.type}:${h.position}`)).toEqual(["note:target:top", "in:target:left", "out:source:right"]);
  });

  it("a declared picture card NOT on the shell (no header): the box and measured, but no declared handles (its component draws them)", () => {
    const { byId } = loaded();
    const n = byId("pic");
    expect([n.width, n.height]).toEqual([272, 189]);
    expect(n.measured).toEqual({ width: 272, height: 189 });
    expect(n.handles).toBeUndefined();
    const p = byId("pending");
    expect([p.width, p.height]).toEqual([170, 236]);
    expect(sizeFor(GEO_PIC, p.data)).toEqual({ w: 170, h: 236 });
  });

  it("auto: the stored height is the content, clamped into [minH, maxH]; no stored height = minH", () => {
    const { byId } = loaded();
    expect([byId("note").width, byId("note").height]).toEqual([220, 140]);
    expect(byId("tall").height).toBe(480);
    expect(byId("fresh").height).toBe(72);
    expect(byId("note").measured).toEqual({ width: 220, height: 140 });
  });

  it("an undeclared type and an UNKNOWN type are the very same objects (byte for byte, I20)", () => {
    const { doc, byId } = loaded();
    expect(byId("plain")).toBe(doc.nodes.find((n) => n.id === "plain"));
    expect(byId("unknown")).toBe(doc.nodes.find((n) => n.id === "unknown"));
    expect(JSON.stringify(byId("unknown"))).toBe(JSON.stringify(NODES().find((n) => n.id === "unknown")));
  });

  it("node.data is never touched: the same object, the same keys, for every node", () => {
    const { doc, byId } = loaded();
    for (const n of doc.nodes) {
      expect(byId(n.id).data).toBe(n.data);
      expect(byId(n.id).data).toEqual(NODES().find((x) => x.id === n.id)!.data);
    }
  });

  it("edges and every other node field are kept (position, id, type)", () => {
    const { doc, store, byId } = loaded();
    expect(store.getState().edges).toBe(doc.edges);
    for (const n of doc.nodes) {
      expect(byId(n.id).position).toBe(n.position);
      expect(byId(n.id).type).toBe(n.type);
    }
  });
});

describe("serialize saves no derived geometry", () => {
  it("no measured and no handles on any node; the derived box IS saved (a cache the next load re-derives)", () => {
    const { store } = loaded();
    const saved = store.getState().serialize();
    for (const n of saved.nodes) {
      expect("measured" in n).toBe(false);
      expect("handles" in n).toBe(false);
    }
    const card = saved.nodes.find((n) => n.id === "card")!;
    expect([card.width, card.height]).toEqual([300, 160]);
    expect(saved.nodes.find((n) => n.id === "unknown")).toEqual(NODES().find((n) => n.id === "unknown"));
  });

  it("stripDerived is the one transient-key list (persistedNode)", () => {
    const n = withGeometry(at("x", "geo.card", {}));
    expect(n.handles).toBeDefined();
    expect(stripDerived(n)).toEqual(persistedNode(n));
    expect("handles" in stripDerived(n)).toBe(false);
    const plain = at("y", "geo.plain", {});
    expect(stripDerived(plain)).toBe(plain);
  });

  it("a save → load round trip derives the same geometry again", () => {
    const { store } = loaded();
    const again = loaded({ ...store.getState().serialize() });
    expect(again.store.getState().nodes).toEqual(store.getState().nodes);
  });
});

describe("normalizeNodes is idempotent", () => {
  it("normalize(normalize(x)) is the SAME array as normalize(x), and every node the same object", () => {
    const once = normalizeNodes(NODES());
    const twice = normalizeNodes(once);
    expect(twice).toBe(once);
    expect(normalizeNodes(twice)).toEqual(once);
  });

  it("nothing to derive → the input array itself", () => {
    const nodes = [at("p", "geo.plain", {}), at("u", "weather.card", {})];
    expect(normalizeNodes(nodes)).toBe(nodes);
  });

  it("withGeometry keeps identity when nothing moved, and repairs a stale box or stale handles", () => {
    const n = withGeometry(at("x", "geo.card", {}));
    expect(withGeometry(n)).toBe(n);
    expect(withGeometry({ ...n, width: 1 }).width).toBe(300);
    expect(withGeometry({ ...n, handles: [] }).handles).toEqual(n.handles);
    // a declared type without a header never carries declared handles
    expect("handles" in withGeometry(at("p", "geo.pic", {}, { handles: n.handles }))).toBe(false);
  });
});

describe("React Flow 12.11: a mirrored `measured` + declared handles = no re-measure on mount", () => {
  type Win = { window?: unknown };
  const g = globalThis as Win;
  let saved: unknown;
  beforeAll(() => {
    saved = g.window;
    g.window = {
      getComputedStyle: () => ({ transform: "none" }),
      DOMMatrixReadOnly: class {
        m22 = 1;
      },
    };
  });
  afterAll(() => {
    g.window = saved;
  });

  /** A fake mounted node element of the given CSS box; a DOM re-parse would call getBoundingClientRect. */
  function element(w: number, h: number) {
    let reparsed = 0;
    const el = {
      offsetWidth: w,
      offsetHeight: h,
      getBoundingClientRect: () => {
        reparsed++;
        return { left: 0, top: 0, width: w, height: h };
      },
      querySelectorAll: () => [],
    };
    return { el: el as unknown as HTMLDivElement, reparsed: () => reparsed };
  }

  function mount(node: Node) {
    const lookup = new Map();
    const parents = new Map();
    const { nodesInitialized } = adoptUserNodes([node], lookup, parents, { checkEquality: true });
    const dom = element(node.width ?? 300, node.height ?? 160);
    const root = { querySelector: () => ({}) } as unknown as HTMLElement;
    const out = updateNodeInternals(new Map([[node.id, { id: node.id, nodeElement: dom.el }]]), lookup, parents, root);
    return { nodesInitialized, ...out, reparsed: dom.reparsed(), internal: lookup.get(node.id) };
  }

  it("a declared node is initialized on adoption and its mount changes nothing (no 'dimensions' change, no handle re-parse)", () => {
    const n = normalizeNodes([at("card", "geo.card", {})])[0];
    const r = mount(n);
    expect(r.nodesInitialized).toBe(true);
    expect(r.changes).toEqual([]);
    expect(r.updatedInternals).toBe(false);
    expect(r.reparsed).toBe(0);
    expect(r.internal.internals.handleBounds.target.map((h: { id: string }) => h.id)).toEqual(["note", "in"]);
  });

  it("control: the same node WITHOUT the mirror is measured on mount (a 'dimensions' change)", () => {
    const n = normalizeNodes([at("card", "geo.card", {})])[0];
    const { measured: _m, ...bare } = n;
    const r = mount(bare as Node);
    expect(r.nodesInitialized).toBe(false);
    expect(r.changes.map((c) => c.type)).toEqual(["dimensions"]);
    expect(r.reparsed).toBe(1);
  });
});
