/**
 * Undo/redo over a fresh store instance (the factory keeps tests isolated
 * from the app singleton).
 */
import { describe, expect, it } from "vitest";
import { createCanvasStore, defaultGenData } from "../src/state/canvasStore";
import { SCHEMA_VERSION } from "../src/types";

function docShape(store: ReturnType<typeof createCanvasStore>) {
  const s = store.getState();
  return { nodes: s.nodes.map((n) => n.id), edges: s.edges.map((e) => e.id) };
}

describe("canvas history", () => {
  it("undoes and redoes add / duplicate / delete", () => {
    const store = createCanvasStore();
    const s = () => store.getState();

    s().addGenNode("imageGen", { x: 0, y: 0 });
    s().addGenNode("videoGen", { x: 300, y: 0 });
    expect(s().nodes).toHaveLength(2);
    const afterAdds = docShape(store);

    s().selectAll();
    s().duplicateSelected();
    expect(s().nodes).toHaveLength(4);

    s().undo();
    expect(docShape(store)).toEqual(afterAdds);

    s().redo();
    expect(s().nodes).toHaveLength(4);

    s().selectAll();
    s().deleteSelected();
    expect(s().nodes).toHaveLength(0);

    s().undo();
    expect(s().nodes).toHaveLength(4);
  });

  it("connect is undoable and duplicate remaps internal edges", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    // a ready image feeding an image generator's ref input — a legal edge
    const created = s().addAssetPlaceholders([{ path: "/a.png", name: "a.png", ephemeral: false }], { x: 0, y: 0 });
    s().updateNodeData(created[0].nodeId, { needsProbe: undefined }); // the probe read it (the kind came from the name)
    s().addGenNode("imageGen", { x: 300, y: 0 });
    const [img, vid] = s().nodes.map((n) => n.id);

    s().onConnect({ source: img, target: vid, sourceHandle: "out", targetHandle: "ref" });
    expect(s().edges).toHaveLength(1);

    s().selectAll();
    s().duplicateSelected();
    expect(s().nodes).toHaveLength(4);
    expect(s().edges).toHaveLength(2);
    // the cloned edge must connect the CLONES, not the originals
    const clone = s().edges[1];
    expect([img, vid]).not.toContain(clone.source);
    expect([img, vid]).not.toContain(clone.target);

    s().undo(); // duplicate
    s().undo(); // connect
    expect(s().edges).toHaveLength(0);
    expect(s().nodes).toHaveLength(2);
  });

  it("deleting a node also removes its edges", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    // a ready image feeding a video generator's ref input — a LEGAL edge (the old imageGen → videoGen @in pair never was)
    const created = s().addAssetPlaceholders([{ path: "/a.png", name: "a.png", ephemeral: false }], { x: 0, y: 0 });
    s().updateNodeData(created[0].nodeId, { needsProbe: undefined }); // the probe read it (the kind came from the name)
    s().addGenNode("videoGen", { x: 300, y: 0 });
    const [img, vid] = s().nodes.map((n) => n.id);
    s().onConnect({ source: img, target: vid, sourceHandle: "out", targetHandle: "ref" });
    expect(s().edges).toHaveLength(1);

    // select only the image node
    store.setState({
      nodes: s().nodes.map((n) => ({ ...n, selected: n.id === img })),
    });
    s().deleteSelected();
    expect(s().nodes.map((n) => n.id)).toEqual([vid]);
    expect(s().edges).toHaveLength(0);
  });
});

describe("canvas store — Phase 2 hooks", () => {
  it("defaultGenData is exactly what addGenNode writes", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    const img = s().addGenNode("imageGen", { x: 0, y: 0 });
    const vid = s().addGenNode("videoGen", { x: 500, y: 0 });
    expect(s().nodes.find((n) => n.id === img)!.data).toEqual(defaultGenData("imageGen"));
    expect(s().nodes.find((n) => n.id === vid)!.data).toEqual(defaultGenData("videoGen"));
    expect(defaultGenData("videoGen")).toEqual({ prompt: "", videoModel: "veo-3-1", mode: "frames", durationSec: 8, batch: 1 }); // the one default (P6.3b, 2026-08-30)
  });

  it("reset() empties the store and clears the id so the autosave s.id gate closes (C3)", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    s().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c1", name: "one", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
    s().addGenNode("imageGen", { x: 0, y: 0 });
    expect(s().id).toBe("c1");
    s().reset();
    expect(s()).toMatchObject({ id: null, nodes: [], edges: [], past: [], future: [], rev: 0, name: "Canvas 1" });
  });
});

describe("undo carries run outcomes (the node status standard, C6 — I5)", () => {
  // a type that declares no box, so the settle's box ("@box") is what the node keeps
  const plain = (id: string, x = 0) => ({ id, type: "x.plain", position: { x, y: 0 }, data: {} as Record<string, unknown> });

  async function harness() {
    const { configureNodeOutcomeSink, settleNodeRun } = await import("../src/kernel/runs/nodeOutcome");
    const { createNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const store = createCanvasStore();
    store.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "cU", name: "u", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [plain("card")], edges: [], updatedAt: 1 });
    configureNodeOutcomeSink(createNodeOutcomeSink({ store, storage: () => ({}) as never }));
    const s = () => store.getState();
    const node = (id: string) => s().nodes.find((n) => n.id === id);
    const data = (id: string) => node(id)?.data as Record<string, unknown> | undefined;
    const settle = (nodeId: string, runId: string) =>
      settleNodeRun({ canvasId: "cU", nodeId, outcome: { status: "done", runId, kind: "gen.video" }, patch: { blobKey: `blob:${runId}`, posterKey: `poster:${runId}` }, box: { width: 480, height: 270 } });
    const done = () => configureNodeOutcomeSink(null);
    return { s, node, data, settle, done };
  }

  it("snapshot → settle → undo keeps the CURRENT lastRun and the keys it wrote (media + box); redo keeps them too", async () => {
    const h = await harness();
    h.s().mutate((d) => ({ nodes: [...d.nodes, plain("other", 600)], edges: d.edges })); // a user action: one snapshot (the card is still "working")
    expect(await h.settle("card", "run_1")).toBe("open");
    h.s().undo();
    expect(h.node("other")).toBeUndefined(); // the user's action was undone …
    expect(h.data("card")).toMatchObject({ blobKey: "blob:run_1", posterKey: "poster:run_1", lastRun: { status: "done", runId: "run_1" } }); // … the outcome was not
    expect([h.node("card")!.width, h.node("card")!.height]).toEqual([480, 270]);
    h.s().redo();
    expect(h.node("other")).toBeDefined();
    expect(h.data("card")).toMatchObject({ blobKey: "blob:run_1", lastRun: { runId: "run_1" } });
    h.done();
  });

  it("a user edit made AFTER the settle still undoes normally (both sides carry the same lastRun)", async () => {
    const h = await harness();
    await h.settle("card", "run_2");
    h.s().mutate((d) => ({ nodes: d.nodes.map((n) => (n.id === "card" ? { ...n, data: { ...n.data, name: "Renamed", blobKey: "blob:user" } } : n)), edges: d.edges }));
    h.s().undo();
    expect(h.data("card")!.name).toBeUndefined(); // the edit is gone
    expect(h.data("card")!.blobKey).toBe("blob:run_2"); // including the key the user overwrote: the snapshot's value (same run on both sides)
    expect(h.data("card")!.lastRun).toMatchObject({ runId: "run_2" });
    h.done();
  });

  it("a later settle wins over an older one on undo; an equal outcome writes nothing", async () => {
    const h = await harness();
    await h.settle("card", "run_a");
    h.s().mutate((d) => ({ nodes: [...d.nodes, plain("x", 900)], edges: d.edges }));
    await h.settle("card", "run_b");
    h.s().undo();
    expect(h.data("card")).toMatchObject({ blobKey: "blob:run_b", lastRun: { runId: "run_b" } });
    h.done();
  });

  it("a card removed by undo while its run was live, settled meanwhile (the ledger), comes back on redo with its outcome and media", async () => {
    const h = await harness();
    h.s().mutate((d) => ({ nodes: [...d.nodes, plain("result", 300)], edges: d.edges })); // Run inserted a result card (one snapshot)
    h.s().undo(); // the user undid it while its run was going
    expect(h.node("result")).toBeUndefined();
    expect(await h.settle("result", "run_3")).toBe("missing"); // nowhere to write — the ledger keeps it
    h.s().redo();
    expect(h.data("result")).toMatchObject({ blobKey: "blob:run_3", posterKey: "poster:run_3", lastRun: { status: "done", runId: "run_3" } });
    expect([h.node("result")!.width, h.node("result")!.height]).toEqual([480, 270]);
    h.done();
  });

  it("the ledger belongs to the canvas: loadDoc clears it", async () => {
    const h = await harness();
    h.s().mutate((d) => ({ nodes: [...d.nodes, plain("r2", 300)], edges: d.edges }));
    const future = structuredClone({ nodes: h.s().nodes, edges: h.s().edges });
    h.s().undo();
    await h.settle("r2", "run_4");
    h.s().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "cU", name: "u", viewport: { x: 0, y: 0, zoom: 1 }, nodes: [plain("card")], edges: [], updatedAt: 1 });
    // a snapshot that brings the card back after the reload finds no ledger entry: the card reads as it was
    h.s().snapshot();
    h.s().mutate((d) => ({ nodes: future.nodes, edges: d.edges }), { snapshot: false });
    h.s().undo();
    h.s().redo();
    expect(h.data("r2")?.lastRun).toBeUndefined();
    h.done();
  });
});
