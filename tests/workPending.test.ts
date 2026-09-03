import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useApp } from "../src/state/appStore";
import { canvasStore } from "../src/state/canvasStore";
import { eventHub } from "../src/kernel/events/hub";
import { workPending } from "../src/kernel/events/work";
import { ingestFiles } from "../src/state/controller";
import { SCHEMA_VERSION } from "../src/types";

beforeEach(() => {
  canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-work", name: "w", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
  useApp.setState({ queuePending: 0 });
});

describe("work.pendingChanged", () => {
  it("the adapter is installed by importing appStore (no bootstrap needed) and is synchronous", () => {
    workPending(3, "gen");
    expect(useApp.getState().queuePending).toBe(3);
    workPending(-1, "gen");
    expect(useApp.getState().queuePending).toBe(2);
    workPending(-2, "gen");
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("never goes below zero (C27)", () => {
    workPending(-5, "ingest");
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("hub-driven 10 → 0 (the gate's literal count; Batch tops out at 4 so no single Run can produce it)", () => {
    for (let i = 0; i < 10; i++) workPending(1, "gen", { nodeId: `n${i}` });
    expect(useApp.getState().queuePending).toBe(10);
    for (let i = 0; i < 10; i++) workPending(-1, "gen", { nodeId: `n${i}` });
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("a Run counts its batch mid-flight (the clamp at 0 would hide an under-count; this is the real check)", async () => {
    const { generateImages } = await import("../src/plugins/gen-kit/genFeature");
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 4, prompt: "p" });
    const p = generateImages(genId, { instant: true });
    expect(useApp.getState().queuePending).toBe(4); // synchronous +4 at insertBatch
    await p;
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("a 10-file drop counts 10 → 0 (probes fail fast in Node — each still counts down) and announces ingest.dropped / ingest.probed", async () => {
    const dropped: unknown[] = [];
    const probed: { ok: boolean }[] = [];
    const off1 = eventHub.on("ingest.dropped", (e) => dropped.push(e.payload));
    const off2 = eventHub.on("ingest.probed", (e) => probed.push(e.payload as { ok: boolean }));
    const files = Array.from({ length: 10 }, (_, i) => ({ path: `/p/${i}.png`, name: `${i}.png`, ephemeral: false }));
    ingestFiles(files, { x: 0, y: 0 });
    expect(useApp.getState().queuePending).toBe(10);
    await vi.waitFor(() => expect(useApp.getState().queuePending).toBe(0), { timeout: 5000 });
    await Promise.resolve();
    expect(dropped).toEqual([{ count: 10 }]);
    expect(probed).toHaveLength(10);
    expect(probed.every((p) => p.ok === false)).toBe(true);
    off1();
    off2();
  });

  it("bumpQueue is gone from the store", () => {
    expect((useApp.getState() as unknown as { bumpQueue?: unknown }).bumpQueue).toBeUndefined();
  });
});
