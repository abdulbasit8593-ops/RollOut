/**
 * FP1-4 — the Navigator's derived view: names from displayName, result
 * cards nested under their generator (edge or genId), canvas order kept,
 * empty generators flagged, what the status dot reads (hasStatus from the
 * manifest, lastRun, the legacy read — never the raw word), tokenized all-terms search over
 * precomputed haystacks with ancestor expansion, visible rows, memoization
 * on array identity, and the §4 budget (≤ 2 ms at 500 nodes — logged).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildNavigator, searchNavigator, selectionSyncPlan, tokenize, visibleRows, type NavEdge, type NavNode } from "../src/navigator/selector";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import "../src/canvas/nodeManifests";
import { ORPHAN_ERROR } from "../src/kernel/runs/nodeView";

const IMG = generatorTypeId("image")!; // armed by tests/setup.ts
const node = (id: string, type: string, data: Record<string, unknown>): NavNode => ({ id, type, data });
const result = (source: string, target: string): NavEdge => ({ source, target, data: { kind: "result" } });

const G1 = node("g1", IMG, { prompt: "sunset over the drone harbour at dusk", model: "m", aspect: "1:1", batch: 2 });
const A = node("a", "asset", { kind: "image", status: "ready", name: "Beach Day.png", path: "C:/clips/Beach Day.png" });
const C1 = node("c1", "genImage", { status: "ready", genId: "g1", batchId: "b", seq: 1, prompt: "sunset over the drone harbour at dusk", model: "m", aspect: "1:1", name: "" });
const T = node("t", "text", { text: "remember the drone shot" });
const C2 = node("c2", "genImage", { status: "queued", genId: "g1", batchId: "b", seq: 2, prompt: "sunset over the drone harbour at dusk", model: "m", aspect: "1:1", name: "" });
const G2 = node("g2", IMG, { prompt: "", model: "m", aspect: "1:1", batch: 1 });
const NODES = [G1, A, C1, T, C2, G2];
const EDGES = [result("g1", "c1")]; // c2 nests through data.genId only

describe("buildNavigator", () => {
  it("names, nesting (edge OR genId), canvas order with children after their parent, the empty flag, the status dot, the haystack", () => {
    const m = buildNavigator(NODES, EDGES);
    expect(m.rows.map((r) => r.id)).toEqual(["g1", "c1", "c2", "a", "t", "g2"]);
    const g1 = m.byId.get("g1")!;
    expect(g1.name).toBe("sunset over the drone harbour at dusk");
    expect(g1.derived).toBe(true);
    expect(g1.empty).toBe(false);
    expect(g1.kind).toBe("generator");
    expect(g1.children).toEqual(["c1", "c2"]);
    const c1 = m.byId.get("c1")!;
    expect(c1.parentId).toBe("g1");
    expect(c1.depth).toBe(1);
    expect(c1.kind).toBe("result");
    expect(c1.name.startsWith(g1.name)).toBe(true); // parent · n
    // the status dot (the node status standard): the row carries what the dot reads, never the raw word
    expect(c1).toMatchObject({ hasStatus: true, statusMode: "problems" });
    expect(c1.legacy).toBeUndefined(); // "ready" means nothing to the status (readiness is the media's)
    expect(m.byId.get("c2")!.legacy?.lastRun).toMatchObject({ status: "interrupted" }); // a live word nobody runs reads Interrupted
    for (const r of m.rows) expect(r).not.toHaveProperty("status");
    expect(g1.hasStatus).toBe(false); // a generator's runs name its result cards, never itself
    expect(m.byId.get("t")!.hasStatus).toBe(false);
    expect(m.byId.get("a")).toMatchObject({ hasStatus: true, hasMedia: true });
    expect(m.byId.get("g2")).toMatchObject({ empty: true, derived: true, name: "Untitled image generator", depth: 0 });
    expect(m.byId.get("a")).toMatchObject({ kind: "media", name: "Beach Day.png", depth: 0 });
    expect(m.byId.get("t")).toMatchObject({ kind: "note", name: "remember the drone shot" });
    expect(m.byId.get("a")!.haystack).toContain("beach day.png");
    expect(m.byId.get("a")!.haystack).toContain("asset");
    expect(m.byId.get("g1")!.haystack).toContain(IMG.toLowerCase());
    expect(m.nodeCount).toBe(6);
  });

  it("is memoized on the arrays' identity — the same model object back until nodes or edges change", () => {
    const a = buildNavigator(NODES, EDGES);
    expect(buildNavigator(NODES, EDGES)).toBe(a);
    expect(buildNavigator([...NODES], EDGES)).not.toBe(a);
    expect(buildNavigator(NODES, [...EDGES])).not.toBe(a);
  });

  it("a result whose generator is gone stays top level; a generator listed after its cards still precedes them; only GENERATORS parent (review R4)", () => {
    const m = buildNavigator([C1, G1], EDGES);
    expect(m.rows.map((r) => r.id)).toEqual(["g1", "c1"]);
    const orphan = buildNavigator([C1], []);
    expect(orphan.rows[0]).toMatchObject({ id: "c1", depth: 0, parentId: null });
    // a card whose genId points at another CARD (a corrupt or foreign document) must not vanish under a parent that is never emitted
    const odd = node("odd", "genImage", { status: "ready", genId: "c1", batchId: "b", seq: 3, prompt: "p", model: "m", aspect: "1:1", name: "odd" });
    const m2 = buildNavigator([G1, C1, odd], [...EDGES, result("c1", "odd")]);
    expect(m2.rows.map((r) => r.id)).toEqual(["g1", "c1", "odd"]);
    expect(m2.byId.get("odd")).toMatchObject({ depth: 0, parentId: null });
    // two cards pointing at each other both stay visible
    const x = node("x", "genImage", { status: "ready", genId: "y", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "1:1", name: "x" });
    const y = node("y", "genImage", { status: "ready", genId: "x", batchId: "b", seq: 2, prompt: "p", model: "m", aspect: "1:1", name: "y" });
    expect(buildNavigator([x, y], []).rows.map((r) => r.id)).toEqual(["x", "y"]);
  });
});

describe("searchNavigator / visibleRows", () => {
  it("tokenizes, needs every term, ignores case, finds a mid-prompt word, expands the parents of matches", () => {
    const m = buildNavigator(NODES, EDGES);
    expect(tokenize("  Drone   HARBOUR ")).toEqual(["drone", "harbour"]);
    const drone = searchNavigator(m, "drone");
    expect([...drone.matches].sort()).toEqual(["c1", "c2", "g1", "t"]); // the prompt, the cards' derived names, the note
    expect([...drone.expand]).toEqual(["g1"]);
    expect([...searchNavigator(m, "DAY.png").matches]).toEqual(["a"]);
    expect(searchNavigator(m, "drone beach").matches.size).toBe(0); // no single row has both
    expect(searchNavigator(m, "").matches.size).toBe(0);
    expect(searchNavigator(m, "   ").matches.size).toBe(0);
    expect([...searchNavigator(m, "harbour dusk").matches].sort()).toEqual(["c1", "c2", "g1"]); // any order, all terms
  });

  it("visible rows: the top level plus expanded children without a search; matches plus their holding parents with one", () => {
    const m = buildNavigator(NODES, EDGES);
    expect(visibleRows(m, null, new Set()).map((r) => r.id)).toEqual(["g1", "a", "t", "g2"]);
    expect(visibleRows(m, null, new Set(["g1"])).map((r) => r.id)).toEqual(["g1", "c1", "c2", "a", "t", "g2"]);
    expect(visibleRows(m, searchNavigator(m, "drone"), new Set()).map((r) => r.id)).toEqual(["g1", "c1", "c2", "t"]);
    expect(visibleRows(m, searchNavigator(m, "queued"), new Set()).map((r) => r.id)).toEqual([]); // status is not searched
  });
});

describe("selectionSyncPlan (review S1)", () => {
  it("names the first selected row in tree order and the collapsed parent to expand first; nothing when nothing is selected", () => {
    const m = buildNavigator(NODES, EDGES);
    expect(selectionSyncPlan(m, new Set(), new Set())).toEqual({ rowId: null, expandParent: null });
    expect(selectionSyncPlan(m, new Set(["a"]), new Set())).toEqual({ rowId: "a", expandParent: null });
    expect(selectionSyncPlan(m, new Set(["c2"]), new Set())).toEqual({ rowId: "c2", expandParent: null }); // the parent is open
    expect(selectionSyncPlan(m, new Set(["c2"]), new Set(["g1"]))).toEqual({ rowId: "c2", expandParent: "g1" }); // folded → expand g1 first
    expect(selectionSyncPlan(m, new Set(["t", "c1"]), new Set(["g1"]))).toEqual({ rowId: "c1", expandParent: "g1" }); // tree order, not selection order
    expect(selectionSyncPlan(m, new Set(["ghost"]), new Set())).toEqual({ rowId: null, expandParent: null });
  });
});

describe("the §4 budget", () => {
  it("builds 600 nodes (100 generators × 4 cards + 100 assets, 400 result edges — past the spec's 500) and logs the cost against the 2 ms budget", () => {
    const nodes: NavNode[] = [];
    const edges: NavEdge[] = [];
    for (let i = 0; i < 100; i++) {
      nodes.push(node(`g${i}`, IMG, { prompt: `prompt number ${i} with a few words about a drone over water`, model: "m", aspect: "1:1", batch: 4 }));
      for (let k = 1; k <= 4; k++) {
        nodes.push(node(`g${i}c${k}`, "genImage", { status: k % 2 ? "ready" : "queued", genId: `g${i}`, batchId: "b", seq: k, prompt: "p", model: "m", aspect: "1:1", name: "" }));
        edges.push(result(`g${i}`, `g${i}c${k}`));
      }
      nodes.push(node(`a${i}`, "asset", { kind: "video", status: "ready", name: `clip ${i}.mp4`, path: `C:/clips/clip ${i}.mp4` }));
    }
    expect(nodes.length).toBe(600);
    buildNavigator(nodes, edges); // warm
    const t0 = performance.now();
    const m = buildNavigator([...nodes], edges);
    const ms = performance.now() - t0;
    console.log(`navigator selector: ${nodes.length} nodes in ${ms.toFixed(2)} ms (model.ms ${m.ms.toFixed(2)}; budget 2 ms at 500 — logged, never failed)`);
    expect(m.rows.length).toBe(600);
    expect(ms).toBeLessThan(200); // a smoke ceiling for CI, not the budget
    const t1 = performance.now();
    const s = searchNavigator(m, "drone water 42");
    expect(performance.now() - t1).toBeLessThan(50);
    expect([...s.matches]).toEqual(["g42"]);
  });
});

describe("the status dot (the node status standard, S4)", () => {
  it("a row carries the node's lastRun as stored and the legacy read of an old word; a stored lastRun wins over any word", () => {
    const outcome = { status: "failed", at: 5, error: "boom" };
    const withRun = node("w", "genImage", { status: "generating", lastRun: outcome, genId: "g1", batchId: "b", seq: 3, prompt: "p", model: "m", aspect: "1:1", name: "w" });
    const failed = node("f", "genImage", { status: "failed", error: "quota", genId: "g1", batchId: "b", seq: 4, prompt: "p", model: "m", aspect: "1:1", name: "f" });
    const live = node("l", "genImage", { status: "generating", runId: "run_x", genId: "g1", batchId: "b", seq: 5, prompt: "p", model: "m", aspect: "1:1", name: "l" });
    const m = buildNavigator([G1, withRun, failed, live], []);
    expect(m.byId.get("w")).toMatchObject({ lastRun: outcome });
    expect(m.byId.get("w")!.legacy).toBeUndefined(); // a lastRun exists: the old word is never read
    expect(m.byId.get("f")!.legacy).toEqual({ lastRun: { status: "failed", at: 0, error: "quota" } });
    expect(m.byId.get("l")!.legacy).toEqual({ lastRun: { status: "interrupted", at: 0, error: ORPHAN_ERROR } }); // a stale live word reads Interrupted, its stamp or not
    expect(m.byId.get("f")!.hasMedia).toBe(false);
  });

  it("no infinite animation on Navigator rows (R7: status never animates on a repeated row; nav-pulse is gone)", () => {
    const css = readFileSync("src/styles.css", "utf8");
    expect(css).not.toContain("nav-pulse");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const animated = rules.filter(([, , body]) => /animation\s*:[^;]*infinite/.test(body)).map(([, sel]) => sel.trim());
    expect(animated.filter((sel) => /\.navp-|\.nav-row|\.navp/.test(sel))).toEqual([]);
  });
});
