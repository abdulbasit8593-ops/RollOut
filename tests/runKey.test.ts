/**
 * Phase 12: the duplicate-request fingerprint and its non-blocking toast.
 * The runKey recipe, the ref-identity chain, the once-per-click toast through
 * the injected seam (generation PROCEEDS either way), and the actionable toast.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { canvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { generateImages } from "../src/plugins/gen-kit/genFeature";
import { computeRunKey, configureGenHistory, refIdentity } from "../src/plugins/gen-kit/runKey";
import { runRegistry } from "../src/kernel/runs/runRegistry";

const emptyDoc = () => ({ schemaVersion: 1 as const, id: "c-runkey", name: "t", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

const baseInputs = () => ({
  kind: "gen.image" as const,
  model: "nano-banana-2",
  testMode: true,
  engineMode: "placeholder",
  aspect: "9:16",
  prompt: "a red fox",
  refs: ["b", "a"],
});

describe("computeRunKey", () => {
  it("is stable across ref order and sensitive to every input", () => {
    const key = computeRunKey(baseInputs());
    expect(key).toBe(computeRunKey({ ...baseInputs(), refs: ["a", "b"] })); // order-insensitive
    for (const change of [
      { model: "nano-banana-pro" },
      { testMode: false }, // a test-mode dupe is NOT a real-money dupe
      { engineMode: "flow" },
      { aspect: "16:9" },
      { prompt: "a red fox " },
      { refs: ["a"] },
      { kind: "gen.video" as const },
      { durationSec: 8 },
      { mode: "frames" },
    ]) {
      expect(computeRunKey({ ...baseInputs(), ...change }), JSON.stringify(change)).not.toBe(key);
    }
  });

  it("refIdentity prefers contentHash, then blobKey, posterKey, path, and finally the node id", () => {
    expect(refIdentity({ id: "n", data: { contentHash: "h", blobKey: "b", path: "p" } })).toBe("h");
    expect(refIdentity({ id: "n", data: { blobKey: "b", posterKey: "pk" } })).toBe("b");
    expect(refIdentity({ id: "n", data: { posterKey: "pk" } })).toBe("pk");
    expect(refIdentity({ id: "n", data: { path: "C:/x.mp4" } })).toBe("C:/x.mp4");
    expect(refIdentity({ id: "n", data: {} })).toBe("n");
  });
});

describe("the duplicate toast (through the injected seam)", () => {
  beforeEach(() => {
    canvasStore.getState().loadDoc(emptyDoc());
    useApp.setState({ toasts: [] });
    runRegistry.reset();
  });
  afterEach(() => {
    configureGenHistory(null);
    vi.useRealTimers();
  });

  const makeGen = () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2, prompt: "castor oil hero" });
    return genId;
  };

  it("a known runKey toasts ONCE per Run click with a Show-it action, and generation still runs", async () => {
    const finds: string[] = [];
    configureGenHistory({
      find: async (projectId, runKey) => {
        finds.push(`${projectId}:${runKey}`);
        return { nodeId: "n-old", canvasId: "c-runkey", ts: 1, count: 1 };
      },
    });
    const genId = makeGen();
    await generateImages(genId, { instant: true, ctx: { projectId: "p1" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(finds).toHaveLength(1); // once per CLICK, not per card
    const toasts = useApp.getState().toasts;
    expect(toasts).toHaveLength(1);
    expect(toasts[0].text).toContain("generated this exact request before");
    expect(toasts[0].action?.label).toBe("Show it");
    // the batch of 2 was produced anyway — never skip
    expect(canvasStore.getState().nodes.filter((n) => n.type === "genImage")).toHaveLength(2);
  });

  it("no project in ctx, or no hit, or no wiring — no toast, no interference", async () => {
    configureGenHistory({ find: async () => undefined });
    await generateImages(makeGen(), { instant: true, ctx: { projectId: "p1" } });
    configureGenHistory({
      find: async () => {
        throw new Error("idb down");
      },
    });
    await generateImages(makeGen(), { instant: true, ctx: { projectId: "p1" } }); // a hint must never break a run
    configureGenHistory({ find: async () => ({ ts: 1, count: 1 }) });
    await generateImages(makeGen(), { instant: true }); // no projectId → no lookup
    await new Promise((r) => setTimeout(r, 0));
    expect(useApp.getState().toasts).toHaveLength(0);
  });

  it("the gen runs carry the runKey (the history service indexes it on done)", async () => {
    const genId = makeGen();
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { configureNodeOutcomeSink } = await import("../src/kernel/runs/nodeOutcome");
    armNodeOutcomeSink(); // the settle writes each card's runId (initApp arms the sink in the app)
    try {
      await generateImages(genId, { instant: true, ctx: { projectId: "p1" } });
    } finally {
      configureNodeOutcomeSink(null);
    }
    const recent = runRegistry.getRuns().recent.filter((r) => r.kind === "gen.image");
    expect(recent.length).toBeGreaterThan(0);
    for (const r of recent) expect(typeof r.runKey).toBe("string");
    // provenance rode along too: every result card knows its run (written by the settle, with its lastRun)
    const cards = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
    for (const c of cards) expect((c.data as { runId?: string }).runId).toMatch(/^run_/);
    for (const c of cards) expect((c.data as { lastRun?: { runId?: string } }).lastRun?.runId).toBe((c.data as { runId?: string }).runId);
  });

  it("an actionable toast lives 6s, a plain one 2.6s", () => {
    vi.useFakeTimers();
    useApp.getState().toast("plain");
    useApp.getState().toast("with action", { label: "Go", run: () => {} });
    expect(useApp.getState().toasts).toHaveLength(2);
    vi.advanceTimersByTime(2600);
    expect(useApp.getState().toasts.map((t) => t.text)).toEqual(["with action"]);
    vi.advanceTimersByTime(3400);
    expect(useApp.getState().toasts).toHaveLength(0);
  });
});
