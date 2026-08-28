/**
 * Undo/redo over a fresh store instance (the factory keeps tests isolated
 * from the app singleton).
 */
import { describe, expect, it } from "vitest";
import { createCanvasStore } from "../src/state/canvasStore";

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
    s().addGenNode("imageGen", { x: 0, y: 0 });
    s().addGenNode("videoGen", { x: 300, y: 0 });
    const [img, vid] = s().nodes.map((n) => n.id);
    s().onConnect({ source: img, target: vid, sourceHandle: "out", targetHandle: "in" });

    // select only the image node
    store.setState({
      nodes: s().nodes.map((n) => ({ ...n, selected: n.id === img })),
    });
    s().deleteSelected();
    expect(s().nodes.map((n) => n.id)).toEqual([vid]);
    expect(s().edges).toHaveLength(0);
  });
});
