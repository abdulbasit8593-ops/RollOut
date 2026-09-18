import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasStore, createCanvasStore, onEdgeCreated } from "../src/state/canvasStore";
import { eventHub } from "../src/kernel/events/hub";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const doc = (id: string): CanvasDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id,
  name: "e",
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  updatedAt: 0,
});

describe("canvas.changed", () => {
  afterEach(() => {
    eventHub.flushThrottled(); // a pending key whose fake timer died would swallow later real-timer emits
    vi.useRealTimers();
  });

  it("a 3-second drag (300 rev bumps) yields ≤ ~10 events per second, the last one carries the final rev — and it means 'rev moved'", async () => {
    vi.useFakeTimers();
    canvasStore.getState().loadDoc(doc("c-drag"));
    const got: { canvasId: string; rev: number }[] = [];
    const off = eventHub.on("canvas.changed", (e) => got.push(e.payload as { canvasId: string; rev: number }));
    for (let i = 0; i < 300; i++) {
      canvasStore.getState().refreshEdges(); // a rev bump — "rev moved", not "content changed" (a viewport move no longer bumps rev, 2026-09-18)
      vi.advanceTimersByTime(10);
    }
    eventHub.flushThrottled();
    vi.useRealTimers();
    await Promise.resolve();
    expect(got.length).toBeLessThanOrEqual(32);
    expect(got.length).toBeGreaterThanOrEqual(28);
    expect(got.at(-1)).toMatchObject({ canvasId: "c-drag", rev: canvasStore.getState().rev });
    off();
  });

  it("is gated: a factory store never emits, reset() (id null) stops emitting, and loadDoc (rev N → 0) emits nothing", async () => {
    const got: unknown[] = [];
    const off = eventHub.on("canvas.changed", (e) => got.push(e.payload));
    const s = createCanvasStore();
    s.getState().addGenNode("imageGen", { x: 0, y: 0 }); // factory store: silent
    canvasStore.getState().loadDoc(doc("c-gate"));
    canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 }); // one real bump…
    canvasStore.getState().loadDoc(doc("c-other")); // …then rev N → 0: silent (id changed too)
    canvasStore.getState().reset();
    canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 }); // id null: silent
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got).toEqual([{ canvasId: "c-gate", rev: expect.any(Number), reason: "store" }]);
    off();
  });
});

describe("canvas.edgeCreated", () => {
  it("fires after onConnect with the edge id, AFTER the onEdgeCreated listeners (documented order, E6)", async () => {
    canvasStore.getState().loadDoc(doc("c-edge"));
    const s = canvasStore.getState();
    const created = s.addAssetPlaceholders([{ path: "/a.png", name: "a.png", ephemeral: false }], { x: 0, y: 0 });
    s.hydrateAsset(created[0].nodeId, { kind: "image", status: "ready" });
    const gen = s.addGenNode("imageGen", { x: 300, y: 0 });
    const seq: string[] = [];
    onEdgeCreated(() => seq.push("onEdgeCreated"));
    const off = eventHub.on("canvas.edgeCreated", (e) => seq.push(`hub:${(e.payload as { edgeId: string }).edgeId}`));
    canvasStore.getState().onConnect({ source: created[0].nodeId, target: gen, sourceHandle: "out", targetHandle: "ref" });
    await Promise.resolve();
    const edgeId = canvasStore.getState().edges[0].id;
    expect(seq).toEqual(["onEdgeCreated", `hub:${edgeId}`]);
    off();
  });
});
