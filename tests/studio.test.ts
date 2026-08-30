/**
 * Phase 9 gate — Studio v0.
 * Task 1: the SDK feed — PoolEntry carries nodeType + name, and
 * MediaService.pool() serves the ready-video pool of the injected nodes
 * (the app wires `() => canvasStore.getState().nodes`; plugins call
 * ctx.media.pool()). Later tasks append: the sequences store (Task 4), the
 * plugin + commands (Task 5), the player (Task 6), the I11 proof (Task 8).
 */
import { describe, expect, it } from "vitest";
import { createMediaService } from "../src/kernel/media/mediaService";
import { readyVideoPool, type PoolNode } from "../src/kernel/media/pool";

const NODES: PoolNode[] = [
  { id: "v1", type: "genVideo", data: { status: "ready", name: "Sunset take 3", blobKey: "genvid:v1", posterKey: "poster:genvid:v1", durationSec: 8 } },
  { id: "a1", type: "asset", data: { status: "ready", kind: "video", name: "beach.mp4", path: "C:/clips/beach.mp4", durationSec: 12.4 } },
  { id: "x1", type: "genVideo", data: { status: "generating", blobKey: "genvid:x1" } },
];

describe("the Studio feed (P9.1, L1/L9)", () => {
  it("PoolEntry carries nodeType and the display name (falling back to the node id)", () => {
    const pool = readyVideoPool(NODES);
    expect(pool.map((e) => [e.nodeId, e.nodeType, e.name])).toEqual([
      ["v1", "genVideo", "Sunset take 3"],
      ["a1", "asset", "beach.mp4"],
    ]);
    expect(readyVideoPool([{ id: "n9", type: "genVideo", data: { status: "ready", blobKey: "genvid:n9" } }])[0].name).toBe("n9");
  });

  it("MediaService.pool(): [] when unwired; the live entries through the injected provider; configure() can wire it later", () => {
    const bare = createMediaService();
    expect(bare.pool()).toEqual([]);
    let nodes: PoolNode[] = [];
    const svc = createMediaService({ poolNodes: () => nodes });
    expect(svc.pool()).toEqual([]);
    nodes = NODES;
    expect(svc.pool().map((e) => e.nodeId)).toEqual(["v1", "a1"]); // a fresh read every call — no cache to invalidate
    expect(svc.pool()[0].handle).toEqual({ src: "blob", key: "genvid:v1" });
    const late = createMediaService();
    late.configure({ poolNodes: () => NODES });
    expect(late.pool()).toHaveLength(2);
  });
});
