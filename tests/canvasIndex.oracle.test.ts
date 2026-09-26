/**
 * The legacy per-card selectors, pinned as ORACLES before the canvas rebuild
 * moves them into one graph index (rebuild step P02; tests only).
 *
 * tests/fixtures/canvasOracles.ts holds a verbatim copy of every selector
 * body that scans the whole graph for one card today (NoteBadge's note
 * texts, the pile badge, the generators' reference names / ingredient count /
 * frame slots, the transcriber's `connected`, the Audio tile's `selected`,
 * the Audio card's source, the edge highlight) plus the seeded graph
 * generator. This file proves three things:
 *   1. each copy IS the code: while a legacy selector still exists in its
 *      source file, the file contains the copy word for word (the check goes
 *      quiet for a selector once the index replaces it — from then on the
 *      copy is the only definition, and 3. keeps it from drifting);
 *   2. the one oracle that is still a plain function (collectNoteTexts) gives
 *      the same answers as the live function on 200 random graphs;
 *   3. the oracles' answers on 200 seeded graphs hash to ONE pinned digest,
 *      and every branch is exercised (a change to a copy or to the generator
 *      turns this red — the index's property test in step C2a compares its
 *      facts with these same oracles on these same graphs).
 * Hand-made graphs with literal answers document the corner cases.
 */
import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { collectNoteTexts } from "../src/plugins/gen-kit/batchOps";
import {
  GRAPH_NODE_TYPES,
  ORACLE_SOURCES,
  fnv1a,
  oracleEdgeFacts,
  oracleFirstFilled,
  oracleImageGenRefNames,
  oracleIngredientCount,
  oracleLastFilled,
  oracleNeighborSelected,
  oracleNodeFacts,
  oracleNoteTexts,
  oraclePyAudioSource,
  oracleStackInfo,
  oracleTranscribeConnected,
  oracleVideoGenRefNames,
  randomGraph,
  type OracleState,
} from "./fixtures/canvasOracles";

const LEGACY = import.meta.glob(
  [
    "/src/plugins/gen-kit/batchOps.ts",
    "/src/canvas/stackInfo.ts",
    "/src/canvas/nodes/*.tsx",
    "/src/canvas/edges/*.tsx",
    "/src/plugins/python-models/nodes/*.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;
const FIXTURE = Object.values(import.meta.glob("/tests/fixtures/canvasOracles.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0];

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function oracleBody(name: string): string {
  const m = new RegExp(`// <oracle:${name}>\\r?\\n([\\s\\S]*?)// </oracle:${name}>`).exec(FIXTURE);
  if (!m) throw new Error(`no <oracle:${name}> markers in tests/fixtures/canvasOracles.ts`);
  return squash(m[1]);
}

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

describe("the oracle copies are the legacy code", () => {
  it("every oracle has a marked body in the fixture, and every legacy selector that still exists contains it word for word", () => {
    expect(FIXTURE).toBeTruthy();
    for (const o of ORACLE_SOURCES) {
      const body = oracleBody(o.name);
      expect(body.length, o.name).toBeGreaterThan(20);
      // an anchor names the whole-graph SCAN (s.nodes / s.edges), so "anchor present" means "the legacy scan is still live"
      if (o.name !== "noteTexts") expect(o.anchor, o.name).toMatch(/\bs\.(nodes|edges)\b/);
      const src = LEGACY[o.file];
      if (src === undefined || !squash(src).includes(squash(o.anchor))) continue; // the index replaced it: the copy is now the definition
      expect(squash(src).includes(body), `${o.file}: the ${o.name} selector differs from its oracle copy — the copy must stay verbatim`).toBe(true);
    }
  });

  it("collectNoteTexts (the one oracle that is still a plain function) answers like its copy on 200 random graphs", () => {
    for (const seed of SEEDS) {
      const g = randomGraph(seed);
      for (const id of [...g.nodes.map((n) => n.id), "ghost"]) {
        expect(collectNoteTexts(g.nodes, g.edges, id), `seed ${seed} node ${id}`).toEqual(oracleNoteTexts(g.nodes, g.edges, id));
      }
    }
  });
});

describe("the generator", () => {
  it("is deterministic and covers every node type and edge shape over the 200 seeds", () => {
    expect(randomGraph(42)).toEqual(randomGraph(42));
    expect(randomGraph(42)).not.toEqual(randomGraph(43));
    const types = new Set<string>();
    const kinds = new Set<string>();
    const handles = new Set<string>();
    let dangling = 0;
    for (const seed of SEEDS) {
      const g = randomGraph(seed);
      for (const n of g.nodes) types.add(String(n.type));
      const ids = new Set(g.nodes.map((n) => n.id));
      for (const e of g.edges) {
        kinds.add(e.data === undefined ? "<no data>" : String((e.data as { kind?: string }).kind ?? "<no kind>"));
        handles.add(String(e.targetHandle));
        if (!ids.has(e.source) || !ids.has(e.target)) dangling++;
      }
    }
    expect([...types].sort()).toEqual([...new Set(GRAPH_NODE_TYPES)].sort());
    expect([...kinds].sort()).toEqual(["<no data>", "<no kind>", "link", "note", "ref", "result"]);
    expect([...handles].sort()).toEqual(["frameFirst", "frameLast", "in", "note", "null", "ref", "undefined"]);
    expect(dangling).toBeGreaterThan(0);
  });
});

describe("the oracles' answers are pinned", () => {
  it("200 seeded graphs: one digest over every node's and edge's facts, and every branch exercised", () => {
    const rows: string[] = [];
    const hit = {
      notes: 0, manyNotes: 0, batchPile: 0, refPile: 0, pileTop: 0, pileUnder: 0,
      refNames: 0, nonStringName: 0, ingredients: 0, first: 0, last: 0, connected: 0,
      selected: 0, source: 0, ghostSource: 0, neighborSelected: 0,
    };
    for (const seed of SEEDS) {
      const g = randomGraph(seed);
      for (const n of g.nodes) {
        const f = oracleNodeFacts(g, n);
        rows.push(`${seed}/${n.id} ${JSON.stringify(f)}`);
        if (f.notes.length) hit.notes++;
        if (f.notes.length > 1) hit.manyNotes++;
        if (f.stack && n.type === "genImage") hit.batchPile++;
        if (f.stack && n.type !== "genImage") hit.refPile++;
        if (f.stack?.isTop) hit.pileTop++;
        if (f.stack && !f.stack.isTop) hit.pileUnder++;
        if (f.imageGenRefNames.length) hit.refNames++;
        if (f.imageGenRefNames.includes("7")) hit.nonStringName++;
        if (f.ingredientCount) hit.ingredients++;
        if (f.firstFilled) hit.first++;
        if (f.lastFilled) hit.last++;
        if (f.transcribeConnected) hit.connected++;
        if (f.selected) hit.selected++;
        if (f.sourceId) hit.source++;
        if ((n.data as { sourceNodeId?: string }).sourceNodeId === "ghost" && f.sourceId === null) hit.ghostSource++;
      }
      for (const e of g.edges) {
        const f = oracleEdgeFacts(g, e);
        rows.push(`${seed}/${e.id} ${JSON.stringify(f)}`);
        if (f.neighborSelected) hit.neighborSelected++;
      }
    }
    for (const [k, v] of Object.entries(hit)) expect(v, `branch "${k}" never ran`).toBeGreaterThan(0);
    expect(rows.length).toBe(ROWS);
    expect(fnv1a(rows.join("\n"))).toBe(DIGEST);
  });
});

// the pinned digest of the 200-graph run above (rows = nodes + edges over seeds 1..200)
const ROWS = 8547;
const DIGEST = "6c9fb640";

// ---------------------------------------------------------------------------
// hand-made graphs, literal answers

const N = (id: string, type: string, data: Record<string, unknown> = {}, extra: Partial<Node> = {}): Node => ({ id, type, position: { x: 0, y: 0 }, data, ...extra });
const E = (id: string, source: string, target: string, data?: Record<string, unknown>, extra: Partial<Edge> = {}): Edge => ({ id, source, target, ...(data ? { data } : {}), ...extra });

describe("corner cases, literally", () => {
  it("note texts: only note edges from TEXT cards, trimmed, blanks dropped, in edge order; a missing source is skipped", () => {
    const s: OracleState = {
      nodes: [N("t1", "text", { text: "  first  " }), N("t2", "text", { text: "   " }), N("t3", "text", { text: "second\nline" }), N("a", "asset", { name: "x" }), N("g", "flow.imageGen")],
      edges: [
        E("e1", "t3", "g", { kind: "note" }),
        E("e2", "t1", "g", { kind: "note" }),
        E("e3", "t2", "g", { kind: "note" }), // blank text
        E("e4", "a", "g", { kind: "note" }), // not a text card
        E("e5", "gone", "g", { kind: "note" }), // dangling
        E("e6", "t1", "g", { kind: "ref" }), // not a note edge
        E("e7", "t1", "g"), // no data at all
      ],
    };
    expect(oracleNoteTexts(s.nodes, s.edges, "g")).toEqual(["second\nline", "first"]);
    expect(oracleNoteTexts(s.nodes, s.edges, "a")).toEqual([]);
  });

  it("piles: a batch pile of generated images, a reference pile into one generator, the top is 'zIndex equals the max' (ties are all on top)", () => {
    const s: OracleState = {
      nodes: [
        N("i1", "genImage", { batchId: "b", stacked: true }, { zIndex: 1 }),
        N("i2", "genImage", { batchId: "b", stacked: true }, { zIndex: 3 }),
        N("i3", "genImage", { batchId: "b", stacked: true }, { zIndex: 3 }),
        N("i4", "genImage", { batchId: "b" }, { zIndex: 9 }), // not stacked: not in the pile, does not raise the top
        N("i5", "genImage", { batchId: "other", stacked: true }), // alone in its batch
        N("r1", "asset", { stacked: true }),
        N("r2", "asset", { stacked: true }, { zIndex: 2 }),
        N("r3", "asset", { stacked: false }, { zIndex: 5 }),
        N("r4", "asset", { stacked: true }), // stacked, but no ref edge
        N("g", "flow.videoGen"),
      ],
      edges: [E("x1", "r1", "g", { kind: "ref" }), E("x2", "r2", "g", { kind: "ref", slot: "first" }), E("x3", "r3", "g", { kind: "ref" })],
    };
    expect(oracleStackInfo(s, "i1")).toEqual({ count: 3, isTop: false });
    expect(oracleStackInfo(s, "i2")).toEqual({ count: 3, isTop: true });
    expect(oracleStackInfo(s, "i3")).toEqual({ count: 3, isTop: true });
    expect(oracleStackInfo(s, "i4")).toBeNull();
    expect(oracleStackInfo(s, "i5")).toBeNull();
    expect(oracleStackInfo(s, "r1")).toEqual({ count: 2, isTop: false });
    expect(oracleStackInfo(s, "r2")).toEqual({ count: 2, isTop: true });
    expect(oracleStackInfo(s, "r3")).toBeNull();
    expect(oracleStackInfo(s, "r4")).toBeNull();
    expect(oracleStackInfo(s, "missing")).toBeNull();
  });

  it("generator inputs: ref names in NODE order (not edge order) with the per-generator fallback; ingredients are slot-less refs; frame slots read data.slot whatever the edge kind", () => {
    const s: OracleState = {
      nodes: [N("b", "asset", { name: "B.jpg" }), N("a", "asset"), N("c", "genImage", { name: 7 }), N("g", "flow.videoGen")],
      edges: [
        E("e1", "c", "g", { kind: "ref" }),
        E("e2", "a", "g", { kind: "ref" }),
        E("e3", "b", "g", { kind: "ref", slot: "first" }),
        E("e4", "b", "g", { kind: "note", slot: "last" }),
        E("e5", "ghost", "g", { kind: "ref" }),
      ],
    };
    expect(oracleImageGenRefNames(s, "g")).toEqual(["B.jpg", "image", "7"]);
    expect(oracleVideoGenRefNames(s, "g")).toEqual(["B.jpg", "media", "7"]);
    expect(oracleIngredientCount(s, "g")).toBe(3); // e1, e2 and the dangling e5
    expect(oracleFirstFilled(s, "g")).toBe(true);
    expect(oracleLastFilled(s, "g")).toBe(true);
    expect(oracleFirstFilled(s, "b")).toBe(false);
  });

  it("the transcriber is connected by ANY edge into it whose target handle is 'in' or absent — a note on 'note' or a rewritten 'ref' does not count", () => {
    const into = (targetHandle: string | null | undefined) => ({ nodes: [N("t", "py.transcribe")], edges: [E("e", "v", "t", { kind: "ref" }, targetHandle === undefined ? {} : { targetHandle })] });
    expect(oracleTranscribeConnected(into("in"), "t")).toBe(true);
    expect(oracleTranscribeConnected(into(null), "t")).toBe(true);
    expect(oracleTranscribeConnected(into(undefined), "t")).toBe(true);
    expect(oracleTranscribeConnected(into("note"), "t")).toBe(false);
    expect(oracleTranscribeConnected(into("ref"), "t")).toBe(false);
  });

  it("the Audio card's source is found by data.sourceNodeId; an edge lights when either end is selected", () => {
    const s: OracleState = {
      nodes: [N("v", "genVideo", {}, { selected: true }), N("au", "py.audio", { sourceNodeId: "v" }), N("x", "asset", {}, { selected: false })],
      edges: [E("e1", "v", "au"), E("e2", "au", "x"), E("e3", "ghost", "v")],
    };
    expect(oraclePyAudioSource(s, { sourceNodeId: "v" })?.id).toBe("v");
    expect(oraclePyAudioSource(s, { sourceNodeId: "ghost" })).toBeUndefined();
    expect(oraclePyAudioSource(s, {})).toBeUndefined();
    expect(oracleNeighborSelected(s, "v", "au")).toBe(true);
    expect(oracleNeighborSelected(s, "au", "x")).toBe(false);
    expect(oracleNeighborSelected(s, "ghost", "v")).toBe(true);
  });
});
