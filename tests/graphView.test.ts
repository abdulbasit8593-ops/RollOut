import { describe, expect, it } from "vitest";
import { compactGraph } from "../src/commands/graphView";
import { CompactGraphSchema } from "../src/commands/schemas";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";

describe("graph.get compact view", () => {
  it("whitelists data per node type, drops RF internals, keeps edges as ids + kind/slot", () => {
    const nodes = [
      {
        id: "a",
        type: "asset",
        position: { x: 1, y: 2 },
        width: 170,
        measured: { width: 170, height: 236 },
        dragging: false,
        selected: true,
        data: { kind: "image", status: "ready", name: "a.png", path: "C:/a.png", posterKey: "poster:a", secret: "no" },
      },
      { id: "g", type: "imageGen", position: { x: 0, y: 0 }, data: { prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true } },
      {
        id: "r",
        type: "genImage",
        position: { x: 0, y: 0 },
        data: { status: "ready", genId: "g", batchId: "b", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" },
      },
      { id: "t", type: "text", position: { x: 0, y: 0 }, data: { text: "note" } },
    ];
    const edges = [{ id: "e", source: "a", target: "g", sourceHandle: "out", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } }];
    const g = compactGraph(nodes as never, edges as never, { canvasId: "c", name: "one", rev: 3 });
    expect(() => assertPayloadSerializable(g)).not.toThrow();
    expect(CompactGraphSchema.safeParse(g).success).toBe(true);
    expect(g.nodes[0]).toEqual({ id: "a", type: "asset", position: { x: 1, y: 2 }, width: 170, height: 236, selected: true, data: { kind: "image", status: "ready", name: "a.png" } });
    expect(g.nodes[1].data).toEqual({ prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true });
    expect(g.nodes[2].data).toEqual({ status: "ready", genId: "g", batchId: "b", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" });
    expect(g.nodes[3].data).toEqual({ text: "note" });
    expect(g.edges).toEqual([{ id: "e", source: "a", target: "g", kind: "ref", slot: "first" }]);
    expect(g).toMatchObject({ canvasId: "c", name: "one", rev: 3, viewport: { x: 0, y: 0, zoom: 1 } });
  });
});
