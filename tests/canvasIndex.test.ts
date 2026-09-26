/**
 * The canvas graph index (rebuild step C2a, data plane R2 + node standard S2).
 *
 * 1. Property: on the 200 seeded graphs of the P02 oracles, every card's and
 *    every edge's facts equal what the legacy per-card selectors answered
 *    (tests/fixtures/canvasOracles.ts — the verbatim copies), and the pool key
 *    equals poolIds(nodes). The same holds after hundreds of random edits
 *    applied through the LIVE service (geometry and selection patches,
 *    structure rebuilds), so the incremental paths never drift from a build.
 * 2. Stability: a position-only / measured-only / dragging change builds no
 *    index, keeps every facts and content object, and notifies only the moved
 *    ids; a selection click keeps untouched cards' facts; an edge remap
 *    (refreshEdges) is nothing at all; typing in a note notifies the note and
 *    the cards it points at — nobody else.
 * 3. The facts the oracles do not cover (inPorts, handlesUsed, source, plugin
 *    ext through registerNodeFacts) are pinned by hand-made graphs.
 */
import type { Edge, Node } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildCanvasIndex,
  classifyChange,
  createCanvasIndexService,
  EMPTY_FACTS,
  KEY_SEP,
  registerNodeFacts,
  type CanvasIndex,
  type CanvasIndexService,
} from "../src/state/canvasIndex";
import { createCanvasStore, type CanvasState } from "../src/state/canvasStore";
import { poolIds } from "../src/kernel/media/pool";
import { perf } from "../src/debug/perf";
import type { StoreApi } from "zustand/vanilla";
import { mulberry32, oracleEdgeFacts, oracleNodeFacts, randomGraph, type OracleNodeFacts, type OracleState } from "./fixtures/canvasOracles";

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

/** the index's facts of one card, in the oracle's shape */
function asOracle(idx: CanvasIndex, id: string): OracleNodeFacts {
  const f = idx.factsById.get(id)!;
  return {
    notes: [...f.notes],
    stack: f.stack ? { count: f.stack.count, isTop: f.stack.isTop } : null,
    imageGenRefNames: f.refs.names.map((n) => n ?? "image"),
    videoGenRefNames: f.refs.names.map((n) => n ?? "media"),
    ingredientCount: f.refs.ingredientCount,
    firstFilled: f.refs.firstFilled,
    lastFilled: f.refs.lastFilled,
    transcribeConnected: f.inputConnected,
    selected: f.selected,
    sourceId: f.source?.id ?? null,
  };
}

function expectMatchesOracles(idx: CanvasIndex, g: OracleState, label: string): void {
  for (const n of g.nodes) expect(asOracle(idx, n.id), `${label} node ${n.id}`).toEqual(oracleNodeFacts(g, n));
  for (const e of g.edges) expect({ neighborSelected: idx.edgeFactsById.get(e.id)!.neighborSelected }, `${label} edge ${e.id}`).toEqual(oracleEdgeFacts(g, e));
  expect([...idx.keys.poolIds], `${label} pool`).toEqual(poolIds(g.nodes));
  expect(idx.keys.selectedKey, `${label} selectedKey`).toBe(g.nodes.filter((n) => n.selected).map((n) => n.id).join(KEY_SEP));
  expect(idx.keys.idsKey).toBe(g.nodes.map((n) => n.id).join(KEY_SEP));
  expect(idx.keys.nodeCount).toBe(g.nodes.length);
}

const builds = () => perf.totals().indexBuilds;

describe("the facts equal the legacy selectors (the P02 oracles)", () => {
  it("200 seeded graphs, built from scratch", () => {
    for (const seed of SEEDS) {
      const g = randomGraph(seed);
      expectMatchesOracles(buildCanvasIndex("c", g.nodes, g.edges), g, `seed ${seed}`);
    }
  });

  it("the live service stays equal to the oracles through random geometry, selection and structure edits", () => {
    for (const seed of SEEDS.slice(0, 60)) {
      const g = randomGraph(seed);
      const store = createCanvasStore();
      const svc = createCanvasIndexService();
      const off = svc.bind(store as unknown as Parameters<CanvasIndexService["bind"]>[0]);
      store.setState({ id: `c${seed}`, nodes: g.nodes, edges: g.edges });
      const rnd = mulberry32(seed * 7919);
      const pickNode = () => store.getState().nodes[Math.floor(rnd() * store.getState().nodes.length)];
      for (let step = 0; step < 12; step++) {
        const s = store.getState();
        if (s.nodes.length === 0) break;
        const n = pickNode();
        const r = rnd();
        if (r < 0.3) store.setState({ nodes: s.nodes.map((x) => (x.id === n.id ? { ...x, position: { x: x.position.x + 5, y: x.position.y }, dragging: true } : x)) });
        else if (r < 0.55) store.setState({ nodes: s.nodes.map((x) => (x.id === n.id ? { ...x, selected: !x.selected } : x)) });
        else if (r < 0.65 && s.edges.length) {
          const e = s.edges[Math.floor(rnd() * s.edges.length)];
          store.setState({ edges: s.edges.map((x) => (x.id === e.id ? { ...x, selected: !x.selected } : x)) });
        } else if (r < 0.75) store.getState().updateNodeData(n.id, rnd() < 0.5 ? { stacked: !(n.data as { stacked?: boolean }).stacked } : { text: `edit ${step}`, name: rnd() < 0.5 ? undefined : `N${step}` });
        else if (r < 0.82) store.setState({ nodes: s.nodes.map((x) => (x.id === n.id ? { ...x, zIndex: Math.floor(rnd() * 4) } : x)) });
        else if (r < 0.9 && s.edges.length) store.setState({ edges: s.edges.filter((_, i) => i !== Math.floor(rnd() * s.edges.length)) });
        else store.setState({ edges: [...s.edges, { id: `add${step}`, source: n.id, target: pickNode().id, data: { kind: rnd() < 0.5 ? "note" : "ref" } }] });
        const now = store.getState();
        expectMatchesOracles(svc.current(), { nodes: now.nodes, edges: now.edges }, `seed ${seed} step ${step}`);
      }
      off();
    }
  });
});

/* ------------------------------------------------------------------ stability */

const N = (id: string, type: string, data: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data, ...extra });
const E = (id: string, source: string, target: string, data?: Record<string, unknown>, extra: Partial<Edge> = {}): Edge => ({ id, source, target, ...(data ? { data } : {}), ...extra });

function fixture(): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: [
      N("t1", "text", { text: "hello" }),
      N("t2", "text", { text: "other" }),
      N("g1", "flow.imageGen", { prompt: "" }),
      N("g2", "flow.videoGen", { prompt: "" }),
      N("a1", "asset", { name: "a.mp4", kind: "video", status: "ready", path: "C:/a.mp4" }),
      N("a2", "asset", { name: "b.jpg", kind: "image", status: "ready", path: "C:/b.jpg" }),
      N("au", "py.audio", { sourceNodeId: "a1", kind: "audio" }),
    ],
    edges: [
      E("n1", "t1", "g1", { kind: "note" }, { targetHandle: "note" }),
      E("n2", "t1", "g2", { kind: "note" }, { targetHandle: "note" }),
      E("n3", "t2", "a2", { kind: "note" }, { targetHandle: "note" }),
      E("r1", "a2", "g1", { kind: "ref" }, { targetHandle: "ref" }),
      E("r2", "a1", "g2", { kind: "ref", slot: "first" }, { targetHandle: "frameFirst" }),
      E("x1", "a1", "au", undefined, { sourceHandle: "out", targetHandle: "in" }),
    ],
  };
}

describe("stability: what each change class costs", () => {
  let store: StoreApi<CanvasState>;
  let svc: CanvasIndexService;
  let off: () => void;
  let heard: string[];
  let global: number;
  const unsubs: (() => void)[] = [];

  beforeEach(() => {
    store = createCanvasStore();
    svc = createCanvasIndexService();
    off = svc.bind(store as unknown as Parameters<CanvasIndexService["bind"]>[0]);
    const f = fixture();
    store.setState({ id: "c1", nodes: f.nodes, edges: f.edges });
    heard = [];
    global = 0;
    for (const n of f.nodes) unsubs.push(svc.subscribeId(n.id, () => heard.push(n.id)));
    for (const e of f.edges) unsubs.push(svc.subscribeEdge(e.id, () => heard.push(`edge:${e.id}`)));
    unsubs.push(svc.subscribe(() => global++));
  });
  afterEach(() => {
    unsubs.splice(0).forEach((u) => u());
    off();
  });

  it("a position-only / measured-only / dragging change: 'geometry', no build, the same facts and content objects, only the moved ids hear it", () => {
    const before = svc.current();
    const facts = new Map(before.factsById);
    const content = new Map(before.contentById);
    const b0 = builds();
    const s = store.getState();
    const moved = s.nodes.map((n) => (n.id === "g1" ? { ...n, position: { x: 40, y: 8 }, dragging: true } : n.id === "a2" ? { ...n, measured: { width: 272, height: 189 } } : n));
    expect(classifyChange(before, moved, s.edges)).toBe("geometry");
    store.setState({ nodes: moved });
    const after = svc.current();
    expect(builds()).toBe(b0);
    for (const [id, f] of facts) expect(after.factsById.get(id), id).toBe(f);
    for (const [id, c] of content) expect(after.contentById.get(id), id).toBe(c);
    expect(after.nodeById.get("g1")!.position).toEqual({ x: 40, y: 8 }); // the entry is swapped: handlers read the moved card
    expect(after.nodes).toBe(store.getState().nodes);
    expect(heard.sort()).toEqual(["a2", "g1"]);
    expect(global).toBe(0);
    expect(after.structureVersion).toBe(before.structureVersion);
  });

  it("a drag of 60 frames builds nothing and wakes nobody but the dragged card", () => {
    const b0 = builds();
    for (let i = 0; i < 60; i++) {
      const s = store.getState();
      store.setState({ nodes: s.nodes.map((n) => (n.id === "a1" ? { ...n, position: { x: i, y: i }, dragging: i < 59 } : n)) });
    }
    expect(builds()).toBe(b0);
    expect(new Set(heard)).toEqual(new Set(["a1"]));
    expect(global).toBe(0);
  });

  it("measuredCount (C2b): a first measure moves it and wakes only subscribeMeasured; a re-measure or a drag does not; a removal counts down", () => {
    let measured = 0;
    unsubs.push(svc.subscribeMeasured(() => measured++));
    const count = () => store.getState().nodes.filter((n) => n.measured).length;
    expect(svc.current().measuredCount).toBe(count());
    const b0 = builds();
    const base = svc.current().measuredCount;
    store.setState({ nodes: store.getState().nodes.map((n) => (n.id === "a1" || n.id === "a2" ? { ...n, measured: { width: 200, height: 150 } } : n)) });
    expect(svc.current().measuredCount).toBe(base + 2);
    expect(measured).toBe(1); // one store write = one signal
    expect(global).toBe(0); // geometry never reaches the global listeners
    store.setState({ nodes: store.getState().nodes.map((n) => (n.id === "a1" ? { ...n, measured: { width: 210, height: 150 }, position: { x: 5, y: 5 } } : n)) });
    expect(measured).toBe(1); // a re-measure of a measured card: the count stays
    expect(builds()).toBe(b0);
    store.setState({ nodes: store.getState().nodes.filter((n) => n.id !== "a2") }); // structure: the rebuild recounts
    expect(svc.current().measuredCount).toBe(count());
    expect(svc.current().measuredCount).toBe(base + 1);
    expect(measured).toBe(2);
  });

  it("a selection click: untouched cards keep their facts objects; the clicked card, its edges and the keys move", () => {
    const before = svc.current();
    const facts = new Map(before.factsById);
    const b0 = builds();
    const s = store.getState();
    const next = s.nodes.map((n) => (n.id === "a2" ? { ...n, selected: true } : n));
    expect(classifyChange(before, next, s.edges)).toBe("selection");
    store.setState({ nodes: next });
    const after = svc.current();
    expect(builds()).toBe(b0);
    for (const [id, f] of facts) if (id !== "a2") expect(after.factsById.get(id), id).toBe(f);
    expect(after.factsById.get("a2")!.selected).toBe(true);
    expect(after.factsById.get("a2")!.notes).toBe(facts.get("a2")!.notes); // the rest of the card's facts are the same objects
    expect(after.edgeFactsById.get("r1")!.neighborSelected).toBe(true);
    expect(after.edgeFactsById.get("n3")!.neighborSelected).toBe(true);
    expect(after.edgeFactsById.get("n1")!.neighborSelected).toBe(false);
    expect(after.keys.selectedKey).toBe("a2");
    expect(after.keys.selectedCount).toBe(1);
    expect(after.selectedIds).toEqual(["a2"]);
    expect(after.selectionVersion).toBe(before.selectionVersion + 1);
    expect(heard.sort()).toEqual(["a2", "edge:n3", "edge:r1"]);
    expect(global).toBe(1);
  });

  it("an edge remap with equal content (refreshEdges) is nothing: no build, no notification", () => {
    const b0 = builds();
    const before = svc.current();
    const remapped = store.getState().edges.map((e) => ({ ...e }));
    expect(classifyChange(before, store.getState().nodes, remapped)).toBe("none");
    store.setState({ edges: remapped });
    expect(builds()).toBe(b0);
    expect(heard).toEqual([]);
    expect(global).toBe(0);
    expect(svc.current().edges).toBe(remapped);
    expect(svc.current().edgeById.get("r1")).toBe(remapped.find((e) => e.id === "r1"));
  });

  it("typing in a note notifies the note and the cards it points at — nobody else", () => {
    const before = svc.current();
    const facts = new Map(before.factsById);
    store.getState().updateNodeData("t1", { text: "hello world" });
    const after = svc.current();
    expect(after.factsById.get("g1")!.notes).toEqual(["hello world"]);
    expect(after.factsById.get("g2")!.notes).toEqual(["hello world"]);
    for (const id of ["t2", "a1", "a2", "au"]) expect(after.factsById.get(id), id).toBe(facts.get(id));
    expect(after.contentById.get("t1")).not.toBe(before.contentById.get("t1"));
    expect(after.contentById.get("g1")).toBe(before.contentById.get("g1"));
    expect(heard.sort()).toEqual(["g1", "g2", "t1"]);
    expect(after.structureVersion).toBe(before.structureVersion + 1);
  });

  it("a data change elsewhere keeps the keys object; a pool change moves only the pool key", () => {
    const before = svc.current();
    store.getState().updateNodeData("t2", { text: "changed" });
    expect(svc.current().keys).toBe(before.keys);
    store.getState().updateNodeData("a2", { status: "processing" }); // leaves the pool
    const k = svc.current().keys;
    expect(k).not.toBe(before.keys);
    expect([...k.poolIds]).toEqual(["a1"]);
    expect(k.poolKey).toBe("a1");
    expect(k.idsKey).toBe(before.keys.idsKey);
  });

  it("another canvas is a full rebuild; an unknown id reads EMPTY_FACTS", () => {
    const b0 = builds();
    store.setState({ id: "c2", nodes: [N("z", "text", { text: "z" })], edges: [] });
    expect(builds()).toBe(b0 + 1);
    expect(svc.current().canvasId).toBe("c2");
    expect(svc.current().factsById.get("g1")).toBeUndefined();
    expect(heard).toContain("g1"); // a removed card hears that it is gone
    expect(svc.current().factsById.get("nope") ?? EMPTY_FACTS).toBe(EMPTY_FACTS);
    expect(Object.isFrozen(EMPTY_FACTS)).toBe(true);
  });
});

/* ------------------------------------------------------------------ the facts the oracles do not cover */

describe("ports, handles, source and batch counts", () => {
  it("inPorts / inputConnected / handlesUsed come from the stored edges (an absent handle is the default port)", () => {
    const idx = buildCanvasIndex("c", [N("v", "asset"), N("t", "py.transcribe"), N("u", "weather.card")], [
      E("e1", "v", "t", undefined, { sourceHandle: "out", targetHandle: "in" }),
      E("e2", "v", "u"), // no handles at all
      E("e3", "u", "t", { kind: "note" }, { sourceHandle: "note-out", targetHandle: "note" }),
      E("e4", "ghost", "u", { kind: "ref" }, { targetHandle: "frameFirst" }),
    ]);
    const t = idx.factsById.get("t")!;
    expect(t.inputConnected).toBe(true);
    expect([...t.inPorts].sort()).toEqual(["in", "note"]);
    const u = idx.factsById.get("u")!;
    expect(u.handlesUsed).toEqual([
      { id: "frameFirst", direction: "in" },
      { id: "in", direction: "in" },
      { id: "note-out", direction: "out" },
    ]);
    expect(u.inputConnected).toBe(true);
    expect(idx.factsById.get("v")!.handlesUsed).toEqual([{ id: "out", direction: "out" }]);
    expect(idx.edgesByNode.get("u")).toEqual(["e2", "e3", "e4"]);
  });

  it("source resolves data.sourceNodeId to the card's name, bytes and length; a missing card is null", () => {
    const idx = buildCanvasIndex("c", [
      N("v", "genVideo", { name: "clip", blobKey: "genvid:v", durationSec: 8, mediaDurationSec: 7.5 }),
      N("au", "py.audio", { sourceNodeId: "v" }),
      N("gone", "py.audio", { sourceNodeId: "ghost" }),
    ], []);
    expect(idx.factsById.get("au")!.source).toEqual({ id: "v", name: "clip", handle: { src: "blob", key: "genvid:v" }, durationSec: 7.5 });
    expect(idx.factsById.get("gone")!.source).toBeNull();
    expect(idx.factsById.get("v")!.source).toBeNull();
  });

  it("batchCountById counts the cards of each batch; facetKey signs every tag and category", () => {
    const idx = buildCanvasIndex("c", [N("a", "genImage", { batchId: "b1", tags: ["x"] }), N("b", "genImage", { batchId: "b1" }), N("c", "genImage", { batchId: "b2", categories: ["k"] })], []);
    expect(idx.batchCountById.get("b1")).toBe(2);
    expect(idx.batchCountById.get("b2")).toBe(1);
    expect(idx.keys.facetKey).toBe("#x@k");
  });

  it("a rebuild reuses every equal facts object (React sees no new snapshot)", () => {
    const f = fixture();
    const a = buildCanvasIndex("c", f.nodes, f.edges);
    const nodes = f.nodes.map((n) => (n.id === "t2" ? { ...n, data: { ...n.data, name: "renamed" } } : n));
    const b = buildCanvasIndex("c", nodes, f.edges, a);
    for (const n of f.nodes) if (n.id !== "t2") expect(b.factsById.get(n.id), n.id).toBe(a.factsById.get(n.id));
    expect(b.factsById.get("t2")).toBe(a.factsById.get("t2")); // a name is not a fact of the note itself
    expect(b.contentById.get("t2")).not.toBe(a.contentById.get("t2"));
  });
});

describe("registerNodeFacts (plugin facts in facts.ext)", () => {
  it("fills ext for the provider's types, refreshes the ids its callback names, and removes them on dispose", () => {
    const store = createCanvasStore();
    const svc = createCanvasIndexService();
    const off = svc.bind(store as unknown as Parameters<CanvasIndexService["bind"]>[0]);
    store.setState({ id: "c", nodes: [N("s1", "seq.sequence", { sequenceId: "q1" }), N("s2", "seq.sequence", { sequenceId: "q2" }), N("x", "text")], edges: [] });
    const summary: Record<string, number> = { q1: 1, q2: 2 };
    let poke: ((ids?: readonly string[]) => void) | null = null;
    const heard: string[] = [];
    for (const id of ["s1", "s2", "x"]) svc.subscribeId(id, () => heard.push(id));
    const dispose = registerNodeFacts({
      id: "seq.summary",
      types: ["seq.sequence"],
      subscribe: (cb) => {
        poke = cb;
        return () => void (poke = null);
      },
      get: (n) => ({ clips: summary[String(n.data.sequenceId)] }),
    });
    expect(svc.current().factsById.get("s1")!.ext).toEqual({ "seq.summary": { clips: 1 } });
    expect(svc.current().factsById.get("x")!.ext).toEqual({});
    expect(heard.sort()).toEqual(["s1", "s2"]);
    expect(() => registerNodeFacts({ id: "seq.summary", types: [], subscribe: () => () => {}, get: () => null })).toThrow();

    heard.length = 0;
    const s2Before = svc.current().factsById.get("s2");
    summary.q1 = 5;
    poke!(["s1", "s2"]);
    expect(svc.current().factsById.get("s1")!.ext).toEqual({ "seq.summary": { clips: 5 } });
    expect(svc.current().factsById.get("s2")).toBe(s2Before); // an equal value is not a change
    expect(heard).toEqual(["s1"]);

    heard.length = 0;
    dispose();
    expect(poke).toBeNull();
    expect(svc.current().factsById.get("s1")!.ext).toEqual({});
    expect(heard.sort()).toEqual(["s1", "s2"]);
    off();
  });
});
