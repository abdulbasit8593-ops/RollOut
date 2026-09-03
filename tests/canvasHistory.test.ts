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
    s().hydrateAsset(created[0].nodeId, { kind: "image", status: "ready" });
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
    s().hydrateAsset(created[0].nodeId, { kind: "image", status: "ready" });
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
