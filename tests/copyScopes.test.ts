/**
 * FP1-4 — copy scopes (spec 4.4, F11): the reverse BFS over ref / link /
 * result edges (never note), the forward results hop, and the clipboard
 * round trip on the real canvas store — copy with a scope, paste with fresh
 * ids and SHARED media keys (bytes never copied), the command's counts.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { COPY_SCOPES, scopeIds, type ScopeEdge } from "../src/canvas/copyScopes";
import { copySelection, hasClipboard, pasteGraph } from "../src/canvas/clipboard";
import { canvasStore } from "../src/state/canvasStore";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import { SCHEMA_VERSION } from "../src/types";
import "../src/canvas/nodeManifests";

const IMG = generatorTypeId("image")!; // armed by tests/setup.ts
const e = (source: string, target: string, kind: string, extra: Record<string, unknown> = {}): ScopeEdge => ({ source, target, data: { kind, ...extra } });

/**
 *   A (asset) --ref--> G1 --result--> C1, C2
 *   C1 --ref(frame slot)--> G2 --result--> C3
 *   T (text) --link--> G2
 *   N (note) --note--> G1
 */
const EDGES: ScopeEdge[] = [e("a", "g1", "ref"), e("g1", "c1", "result"), e("g1", "c2", "result"), e("c1", "g2", "ref", { slot: "first" }), e("g2", "c3", "result"), e("t", "g2", "link"), e("n", "g1", "note")];
const sorted = (s: Set<string>) => [...s].sort();

describe("scopeIds", () => {
  it("nodes = the seeds; upstream = seeds + ancestors over ref/link/result backwards, never over note; upstream+results adds the cards the set made", () => {
    expect(COPY_SCOPES).toEqual(["nodes", "upstream", "upstream+results"]);
    expect(sorted(scopeIds(EDGES, ["g2"], "nodes"))).toEqual(["g2"]);
    expect(sorted(scopeIds(EDGES, ["g2"], "upstream"))).toEqual(["a", "c1", "g1", "g2", "t"]); // the frame slot, its generator, that generator's input, the link — not N, not C2/C3
    expect(sorted(scopeIds(EDGES, ["g2"], "upstream+results"))).toEqual(["a", "c1", "c2", "c3", "g1", "g2", "t"]); // + every card the set's generators made
    expect(sorted(scopeIds(EDGES, ["c3"], "upstream"))).toEqual(["a", "c1", "c3", "g1", "g2", "t"]); // a card's producer is its ancestor
    expect(sorted(scopeIds(EDGES, ["a"], "upstream"))).toEqual(["a"]); // nothing feeds an asset
    expect(sorted(scopeIds(EDGES, ["a"], "upstream+results"))).toEqual(["a"]); // an asset makes no cards
    expect(sorted(scopeIds(EDGES, ["g1"], "upstream+results"))).toEqual(["a", "c1", "c2", "g1"]); // C1's downstream G2 is not upstream of G1
    expect(sorted(scopeIds(EDGES, ["n"], "upstream"))).toEqual(["n"]);
    expect(sorted(scopeIds(EDGES, ["g1", "g2"], "upstream"))).toEqual(["a", "c1", "g1", "g2", "t"]);
    expect(sorted(scopeIds([e("x", "y", "ref"), e("y", "x", "ref")], ["x"], "upstream"))).toEqual(["x", "y"]); // a cycle terminates
    expect(sorted(scopeIds([{ source: "p", target: "q" }], ["q"], "upstream"))).toEqual(["q"]); // an edge without a kind is not lineage
  });
});

describe("the clipboard with a scope", () => {
  const at = { x: 0, y: 0 };
  const doc = () => ({
    schemaVersion: SCHEMA_VERSION,
    id: "c-scopes",
    name: "scopes",
    nodes: [
      { id: "a", type: "asset", position: at, data: { kind: "image", status: "ready", name: "a.png", blobKey: "blob:a", posterKey: "poster:a" } },
      { id: "g1", type: IMG, position: { x: 100, y: 0 }, data: { prompt: "p", model: "m", aspect: "1:1", batch: 1 } },
      { id: "c1", type: "genImage", position: { x: 200, y: 0 }, data: { status: "ready", genId: "g1", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "1:1", name: "c1", blobKey: "genimg:c1" } },
      { id: "g2", type: IMG, position: { x: 300, y: 0 }, data: { prompt: "q", model: "m", aspect: "1:1", batch: 1 }, selected: true },
      { id: "n", type: "text", position: { x: 0, y: 100 }, data: { text: "note" } },
    ],
    edges: EDGES.filter((x) => ["a", "g1", "c1", "g2", "n"].includes(x.source) && ["a", "g1", "c1", "g2", "n"].includes(x.target)).map((x, i) => ({ id: `e${i}`, source: x.source, target: x.target, type: "flow", data: x.data })),
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
  });
  beforeEach(() => canvasStore.getState().loadDoc(doc() as never));

  it("copySelection(upstream) takes the ancestors along; paste regenerates ids, remaps genId, keeps the SAME blob/poster keys, and is one undo step", () => {
    expect(copySelection("upstream")).toEqual({ copied: 4, workflow: 5 }); // g2 + c1 + g1 + a; the workflow reading still holds n through its note edge
    expect(hasClipboard()).toBe(true);
    const before = canvasStore.getState().nodes.length;
    const p0 = canvasStore.getState().past.length;
    pasteGraph("selection", { x: 1000, y: 1000 });
    const s = canvasStore.getState();
    expect(s.nodes.length).toBe(before + 4);
    expect(s.past.length).toBe(p0 + 1);
    const pasted = s.nodes.slice(before);
    expect(new Set(pasted.map((n) => n.id)).size).toBe(4);
    for (const n of pasted) expect(["a", "g1", "c1", "g2"]).not.toContain(n.id); // fresh ids
    const asset = pasted.find((n) => n.type === "asset")!;
    expect(asset.data).toMatchObject({ blobKey: "blob:a", posterKey: "poster:a" }); // handles shared — bytes never copied (F11)
    const card = pasted.find((n) => n.type === "genImage")!;
    const gen1 = pasted.find((n) => n.type === IMG && (n.data as { prompt: string }).prompt === "p")!;
    expect((card.data as { genId: string }).genId).toBe(gen1.id); // the owner came along → remapped
    expect(s.edges.filter((x) => pasted.some((n) => n.id === x.source)).length).toBe(3); // the three lineage edges inside the copy travelled
  });

  it("the default scope is the bare selection (today's Ctrl+C); the command reports both counts", async () => {
    expect(copySelection()).toEqual({ copied: 1, workflow: 5 });
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    expect(await bus.dispatch("canvas.copySelection", {})).toMatchObject({ ok: true, value: { copied: 1, workflow: 5 } });
    expect(await bus.dispatch("canvas.copySelection", { scope: "upstream+results" })).toMatchObject({ ok: true, value: { copied: 4, workflow: 5 } });
    expect((await bus.dispatch("canvas.copySelection", { scope: "everything" })).ok).toBe(false);
    canvasStore.getState().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: false })), edges: d.edges }), { snapshot: false });
    expect(copySelection("upstream")).toEqual({ copied: 0, workflow: 0 }); // nothing selected — the clipboard is left alone
  });
});
