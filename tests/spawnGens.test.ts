import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasStore, defaultGenData } from "../src/state/canvasStore";
import { spawnFrameGens, spawnIngredientGens } from "../src/canvas/spawnGens";
import { refNodesOf, slotEdgeOf } from "../src/plugins/gen-kit/genFeature";
import { SCHEMA_VERSION, type FlowEdgeData } from "../src/types";

function imageDoc() {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: "c-spawn",
    name: "t",
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
    edges: [],
    nodes: [
      { id: "img1", type: "asset", position: { x: 0, y: 0 }, width: 200, data: { kind: "image", status: "ready", name: "a.png", path: "/a.png" } },
      { id: "img2", type: "asset", position: { x: 0, y: 400 }, width: 200, data: { kind: "image", status: "ready", name: "b.png", path: "/b.png" } },
    ],
  };
}
beforeEach(() => canvasStore.getState().loadDoc(imageDoc()));

describe("spawnGens writes the generator data addGenNode writes and real edgeRules edges", () => {
  it("frame spawn: one videoGen per image in frames mode, edge slot 'first' that slotEdgeOf finds", () => {
    spawnFrameGens(["img1", "img2"], "first");
    const gens = canvasStore.getState().nodes.filter((n) => n.type === "flow.videoGen");
    expect(gens).toHaveLength(2);
    for (const g of gens) {
      expect(g.data).toEqual(defaultGenData("videoGen"));
      expect(g.id.startsWith("videoGen_")).toBe(true);
      expect([g.width, g.height]).toEqual([440, 212]); // F3: the manifest's box (createNode), never a literal
      const e = slotEdgeOf(g.id, "first");
      expect(e).toBeDefined();
      expect(e).toMatchObject({ sourceHandle: "out", targetHandle: "frameFirst", type: "flow" });
      expect(e!.data as FlowEdgeData).toEqual({ kind: "ref", slot: "first", deletable: true, tone: "normal" });
    }
    expect(canvasStore.getState().past).toHaveLength(1); // one undo step
  });

  it("ingredient spawn (one gen for all): videoGen is born in ingredients mode and refNodesOf sees every image", () => {
    spawnIngredientGens(["img1", "img2"], "flow.videoGen", "one");
    const [g] = canvasStore.getState().nodes.filter((n) => n.type === "flow.videoGen");
    expect(g.data).toEqual({ ...defaultGenData("videoGen"), mode: "ingredients" });
    expect(refNodesOf(g.id).map((n) => n.id).sort()).toEqual(["img1", "img2"]);
    expect((g.data as Record<string, unknown>).ingredients).toBeUndefined();
  });

  it("ingredient spawn (each) for image gens writes the image defaults", () => {
    spawnIngredientGens(["img1", "img2"], "flow.imageGen", "each");
    const gens = canvasStore.getState().nodes.filter((n) => n.type === "flow.imageGen");
    expect(gens).toHaveLength(2);
    for (const g of gens) expect(g.data).toEqual(defaultGenData("imageGen"));
  });

  it("unknown ids spawn nothing and take no snapshot", () => {
    spawnFrameGens(["ghost"], "last");
    expect(canvasStore.getState().nodes).toHaveLength(2);
    expect(canvasStore.getState().past).toHaveLength(0);
  });
});

