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
      // v6 canonical id — the whitelist keys on flow.* (a pre-v6 doc is rewritten at load, so old ids never reach graph.get)
      { id: "g", type: "flow.imageGen", position: { x: 0, y: 0 }, data: { prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true } },
      {
        id: "r",
        type: "genImage",
        position: { x: 0, y: 0 },
        data: { status: "ready", genId: "g", batchId: "b", runId: "run_1", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" },
      },
      {
        id: "v",
        type: "genVideo",
        position: { x: 0, y: 0 },
        // Phase 12: runId/aspect/mode ride the whitelist; a secret-named stray must not
        data: { status: "ready", genId: "g", batchId: "b", runId: "run_2", prompt: "p", videoModel: "veo-3-1", durationSec: 8, aspect: "9:16", mode: "frames", name: "v", secret: "never" },
      },
      { id: "t", type: "text", position: { x: 0, y: 0 }, data: { text: "note" } },
    ];
    const edges = [{ id: "e", source: "a", target: "g", sourceHandle: "out", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } }];
    const g = compactGraph(nodes as never, edges as never, { canvasId: "c", name: "one", rev: 3 });
    expect(() => assertPayloadSerializable(g)).not.toThrow();
    expect(CompactGraphSchema.safeParse(g).success).toBe(true);
    expect(g.nodes[0]).toEqual({ id: "a", type: "asset", position: { x: 1, y: 2 }, width: 170, height: 236, selected: true, displayName: "a.png", data: { kind: "image", status: "ready", name: "a.png" } });
    expect(g.nodes[1].data).toEqual({ prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true });
    // FP1-2: the ONE derived name rides every compact node (generator ← prompt; card ← its own name; note ← first line)
    expect(g.nodes.map((x) => x.displayName)).toEqual(["a.png", "p", "n", "v", "note"]);
    expect(g.nodes[2].data).toEqual({ status: "ready", genId: "g", batchId: "b", runId: "run_1", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" });
    expect(g.nodes[3].data).toEqual({ status: "ready", genId: "g", batchId: "b", runId: "run_2", prompt: "p", videoModel: "veo-3-1", durationSec: 8, aspect: "9:16", mode: "frames", name: "v" });
    expect(g.nodes[4].data).toEqual({ text: "note" });
    expect(g.edges).toEqual([{ id: "e", source: "a", target: "g", kind: "ref", slot: "first" }]);
    expect(g).toMatchObject({ canvasId: "c", name: "one", rev: 3, viewport: { x: 0, y: 0, zoom: 1 } });
  });
});
