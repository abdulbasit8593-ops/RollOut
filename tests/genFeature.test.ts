/**
 * Exercises the generation graph logic end to end (Node environment: the
 * engine returns stub blobs instantly, object URLs are skipped).
 *
 * The node status standard S6: result cards are born status-free, the ONE
 * batch run names every card (`nodeIds`) and the canvas captured at the Run
 * click, nothing writes the canvas store while it works, and ONE
 * settleNodeRuns commit writes every card's media + lastRun — on the
 * captured canvas even after a tab switch (the app's outcome sink is armed
 * here, as initApp arms it).
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import {
  curateBatch,
  deleteUnpicked,
  expandBatch,
  expandRefs,
  collapseRefs,
  generateImages,
  refNodesOf,
  togglePick,
  newVideoFromMedia,
} from "../src/plugins/gen-kit/genFeature";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { eventHub } from "../src/kernel/events/hub";
import { queueStats, submitJob } from "../src/plugins/gen-kit/jobQueue";
import { setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { getStorage } from "../src/storage/storage";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { SCHEMA_VERSION, type CanvasDoc, type FlowEdgeData, type GenImageData } from "../src/types";

function emptyDoc() {
  return {
    schemaVersion: 1 as const,
    id: "c-test",
    name: "test",
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
  };
}

function genImages() {
  return canvasStore.getState().nodes.filter((n) => n.type === "genImage");
}

/** A job that holds the queue's one slot until released (the placeholder transport then waits behind it). */
const releasers: (() => void)[] = [];
function hog(): () => void {
  let release!: () => void;
  void submitJob({ label: "hog", run: () => new Promise<void>((r) => (release = r)) });
  const fn = () => release();
  releasers.push(fn);
  return fn;
}

beforeEach(() => {
  expect(queueStats(), "a previous test leaked a queue slot").toEqual({ running: 0, queued: 0 });
  runRegistry.reset();
  canvasStore.getState().loadDoc(emptyDoc());
  armNodeOutcomeSink(); // the one terminal writer's app sink (initApp arms it in the app)
});

afterEach(async () => {
  for (const r of releasers.splice(0)) r();
  setFlowConfig({ concurrency: 2 });
  await new Promise((r) => setTimeout(r, 0));
  configureNodeOutcomeSink(null);
});

describe("generateImages", () => {
  it("creates <batch> preview nodes wired to the generator, then settles them done with their bytes", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3, prompt: "castor oil pack hero" });

    await generateImages(genId, { instant: true });

    const images = genImages();
    expect(images).toHaveLength(3);
    for (const img of images) {
      const d = img.data as GenImageData;
      expect(d).not.toHaveProperty("status");
      expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.image", runId: d.runId });
      expect(d.lastRun?.wrote).toEqual(expect.arrayContaining(["blobKey", "width", "height", "avgColor", "runId"]));
      expect(d.blobKey).toBeTruthy();
      // every preview hangs off the generator with an auto (non-deletable) edge
      const edge = canvasStore
        .getState()
        .edges.find((e) => e.source === genId && e.target === img.id);
      expect(edge).toBeTruthy();
      expect((edge!.data as FlowEdgeData).kind).toBe("result");
      expect((edge!.data as FlowEdgeData).deletable).toBe(false);
    }
    // all previews sit to the right of the generator
    const gen = canvasStore.getState().nodes.find((n) => n.id === genId)!;
    for (const img of images) expect(img.position.x).toBeGreaterThan(gen.position.x);
  });

  it("a second run forms a new batch column further right", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2 });
    await generateImages(genId, { instant: true });
    const firstX = genImages()[0].position.x;
    await generateImages(genId, { instant: true });
    const batches = new Set(genImages().map((n) => (n.data as GenImageData).batchId));
    expect(batches.size).toBe(2);
    const maxX = Math.max(...genImages().map((n) => n.position.x));
    expect(maxX).toBeGreaterThan(firstX);
  });
});

describe("picking & piles", () => {
  it("picking one image dims + stacks the rest and re-tones the edges", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 4 });
    await generateImages(genId, { instant: true });

    const [first, ...rest] = genImages();
    togglePick(first.id);

    const picked = canvasStore.getState().nodes.find((n) => n.id === first.id)!;
    expect((picked.data as GenImageData).picked).toBe(true);
    expect((picked.data as GenImageData).stacked).toBe(false);

    for (const r of rest) {
      const n = canvasStore.getState().nodes.find((x) => x.id === r.id)!;
      expect((n.data as GenImageData).dimmed).toBe(true);
      expect((n.data as GenImageData).stacked).toBe(true);
    }

    const edges = canvasStore.getState().edges.filter((e) => e.source === genId);
    const pickedEdge = edges.find((e) => e.target === first.id)!;
    expect((pickedEdge.data as FlowEdgeData).tone).toBe("accent");

    // exactly one visible pile edge, carrying the unpicked count
    const pileEdges = edges.filter((e) => e.target !== first.id);
    const visible = pileEdges.filter((e) => !e.hidden);
    expect(visible).toHaveLength(1);
    expect((visible[0].data as FlowEdgeData).countLabel).toBe(3);
    expect((visible[0].data as FlowEdgeData).tone).toBe("dim");
  });

  it("expandBatch spreads the pile back out (still dimmed), deleteUnpicked removes it", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId, { instant: true });

    const [keep] = genImages();
    const batchId = (keep.data as GenImageData).batchId;
    togglePick(keep.id);
    expandBatch(genId, batchId);

    for (const n of genImages()) {
      expect((n.data as GenImageData).stacked).toBe(false);
    }
    const dimmedCount = genImages().filter((n) => (n.data as GenImageData).dimmed).length;
    expect(dimmedCount).toBe(2);

    deleteUnpicked(genId, batchId);
    expect(genImages()).toHaveLength(1);
    expect(genImages()[0].id).toBe(keep.id);
  });
});

describe("reference piles", () => {
  it("collapse hides all but one counted edge; expand restores the column", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 1000, y: 0 });
    // wire three fake image assets in as references
    const files = [
      { path: "/a.png", name: "a.png", ephemeral: false },
      { path: "/b.png", name: "b.png", ephemeral: false },
      { path: "/c.png", name: "c.png", ephemeral: false },
    ];
    const created = canvasStore.getState().addAssetPlaceholders(files, { x: 0, y: 0 });
    canvasStore.getState().mutate((draft) => ({
      nodes: draft.nodes,
      edges: [
        ...draft.edges,
        ...created.map((c, i) => ({
          id: `e${i}`,
          type: "flow",
          source: c.nodeId,
          target: genId,
          targetHandle: "ref",
          data: { kind: "ref", deletable: true, tone: "normal" } as FlowEdgeData,
        })),
      ],
    }));

    expect(refNodesOf(genId)).toHaveLength(3);
    collapseRefs(genId);

    const refEdges = canvasStore.getState().edges.filter((e) => e.target === genId);
    const visible = refEdges.filter((e) => !e.hidden);
    expect(visible).toHaveLength(1);
    expect((visible[0].data as FlowEdgeData).countLabel).toBe(3);
    const gen = canvasStore.getState().nodes.find((n) => n.id === genId)!;
    expect(gen.data.refsCollapsed).toBe(true);

    expandRefs(genId);
    const after = canvasStore.getState().edges.filter((e) => e.target === genId);
    expect(after.every((e) => !e.hidden)).toBe(true);
    expect(after.every((e) => !(e.data as FlowEdgeData).countLabel)).toBe(true);
  });
});

describe("in-use results", () => {
  it("a result feeding another generator stays expanded and undimmed", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId, { instant: true });
    const consumed = genImages()[0];
    newVideoFromMedia(consumed.id); // image → videoGen frame source

    const after = genImages().find((n) => n.id === consumed.id)!;
    expect((after.data as GenImageData).stacked).toBeFalsy(); // 2026-09-17: no settle-time layout writes `stacked: false` any more
    expect((after.data as GenImageData).dimmed).toBeFalsy();
    // everything expanded: every result edge visible, nothing stacked
    const edges = canvasStore.getState().edges.filter((e) => e.source === genId);
    expect(edges.every((e) => !e.hidden)).toBe(true);
    expect(genImages().every((n) => !(n.data as GenImageData).stacked)).toBe(true);
  });
});

describe("the node status standard S6 — generation settles through the one writer", () => {
  const docOf = (id: string, nodes: CanvasDoc["nodes"] = [], edges: CanvasDoc["edges"] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id, name: id, nodes, edges, viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

  it("cards are born status-free; the ONE batch run names every created card and the canvas captured at the click (lane gen, verb Generating)", async () => {
    setFlowConfig({ concurrency: 1 });
    hog();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId);
    const cards = genImages();
    expect(cards).toHaveLength(3);
    for (const c of cards) {
      expect(c.data).not.toHaveProperty("status");
      expect(c.data).not.toHaveProperty("runId");
      expect(c.data).not.toHaveProperty("lastRun");
    }
    const runs = runRegistry.getRuns().active.filter((r) => r.kind === "gen.image");
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ nodeIds: cards.map((c) => c.id), nodeId: cards[0].id, canvasId: "c-test", lane: "gen", verb: "Generating", settles: true, status: "queued" });
    // every card reads the run itself — card 3 too (never a stamp in node data)
    for (const c of cards) expect(runRegistry.activeForNode(c.id)?.runId).toBe(runs[0].runId);
    expect(runRegistry.activeForNode(genId)).toBeUndefined(); // a generator is never a run's node: Run stays clickable
  });

  it("zero canvas-store writes between insertBatch and the settle; the settle is ONE commit writing media + lastRun on every card, before the run leaves the registry", async () => {
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId);
    const ids = genImages().map((c) => c.id);
    let writes = 0;
    let doneBeforeWrite: boolean | null = null;
    const off = canvasStore.subscribe(() => {
      writes++;
      doneBeforeWrite ??= runRegistry.getRuns().active.some((r) => r.kind === "gen.image") === false;
    });
    try {
      release();
      await vi.waitFor(() => expect(ids.every((id) => (canvasStore.getState().nodes.find((n) => n.id === id)!.data as GenImageData).lastRun)).toBe(true));
      await vi.waitFor(() => expect(runRegistry.getRuns().active.filter((r) => r.kind === "gen.image")).toHaveLength(0));
    } finally {
      off();
    }
    expect(writes).toBe(1); // no runId stamp, no "generating" word, no per-card ready write: the settle alone
    expect(doneBeforeWrite).toBe(false); // the run was still live when its cards were written (never a card without a run AND an outcome)
    for (const id of ids) {
      const d = canvasStore.getState().nodes.find((n) => n.id === id)!.data as GenImageData;
      expect(d).toMatchObject({ blobKey: `genimg:${id}`, lastRun: { status: "done", kind: "gen.image" } });
      expect(d).not.toHaveProperty("status");
    }
  });

  it("the settle announces node.statusChanged {recorded:true} once per card; the registry announced queued and running (recorded:false)", async () => {
    const seen: { nodeId: string; status: string; recorded?: boolean }[] = [];
    const offEv = eventHub.on("node.statusChanged", (e) => seen.push(e.payload as { nodeId: string; status: string; recorded?: boolean }));
    try {
      const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
      canvasStore.getState().updateNodeData(genId, { batch: 2 });
      await generateImages(genId, { instant: true });
      await Promise.resolve();
      for (const c of genImages()) {
        expect(seen.filter((s) => s.nodeId === c.id).map((s) => [s.status, s.recorded])).toEqual([["queued", false], ["running", false], ["done", true]]);
      }
    } finally {
      offEv();
    }
  });

  it("switching canvas mid-generation lands the media and lastRun in the CLOSED canvas's stored document; the open canvas is untouched", async () => {
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2 });
    await generateImages(genId);
    const ids = genImages().map((c) => c.id);
    // the user leaves: canvas c-test is saved as it is (cards without media) and another canvas opens
    const st = canvasStore.getState();
    await getStorage().saveCanvas(docOf("c-test", st.nodes, st.edges));
    canvasStore.getState().loadDoc(docOf("c-other"));
    const otherRev = canvasStore.getState().rev;
    release();
    await vi.waitFor(async () => {
      const stored = await getStorage().loadCanvas("c-test");
      const cards = stored!.nodes.filter((n) => ids.includes(n.id));
      expect(cards.map((n) => (n.data as GenImageData).lastRun?.status)).toEqual(["done", "done"]);
    });
    const stored = (await getStorage().loadCanvas("c-test"))!;
    for (const id of ids) {
      const d = stored.nodes.find((n) => n.id === id)!.data as GenImageData;
      expect(d.blobKey).toBe(`genimg:${id}`);
      expect(d.runId).toBe(d.lastRun?.runId);
      expect(d).not.toHaveProperty("status");
    }
    expect(canvasStore.getState().id).toBe("c-other");
    expect(canvasStore.getState().nodes).toHaveLength(0);
    expect(canvasStore.getState().rev).toBe(otherRev);
  });

  it("run.cancel on card 3 of a x4 batch cancels the ONE run: all four cards settle cancelled (calm, no error), in one commit", async () => {
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 4 });
    await generateImages(genId);
    const cards = genImages();
    expect(cards).toHaveLength(4);
    const runId = runRegistry.activeForNode(cards[0].id)!.runId;
    let writes = 0;
    const off = canvasStore.subscribe(() => writes++);
    try {
      const r = await bus.dispatch("run.cancel", { nodeId: cards[2].id });
      expect(r.ok && r.value).toEqual({ cancelled: 1, runIds: [runId] });
      await vi.waitFor(() => expect(cards.map((c) => (canvasStore.getState().nodes.find((n) => n.id === c.id)!.data as GenImageData).lastRun?.status)).toEqual(["cancelled", "cancelled", "cancelled", "cancelled"]));
    } finally {
      off();
    }
    expect(writes).toBe(1);
    for (const c of cards) {
      const d = canvasStore.getState().nodes.find((n) => n.id === c.id)!.data as GenImageData;
      expect(d.lastRun).toMatchObject({ status: "cancelled", runId, kind: "gen.image" });
      expect(d.lastRun).not.toHaveProperty("error");
      expect(d).not.toHaveProperty("blobKey");
    }
    await vi.waitFor(() => expect(runRegistry.getRun(runId)?.status).toBe("cancelled")); // the run ends right AFTER its cards settled
    release();
  });

  it("curateBatch keeps a card whose run is live (the registry, never a word) and piles it once the run settled", async () => {
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId);
    const [a, b, c] = genImages();
    const batchId = (a.data as GenImageData).batchId;
    curateBatch(genId, batchId); // nothing picked, all three live: all kept in the column
    expect(genImages().map((n) => Boolean((n.data as GenImageData).stacked))).toEqual([false, false, false]);
    release();
    await vi.waitFor(() => expect(runRegistry.activeForNode(a.id)).toBeUndefined());
    curateBatch(genId, batchId); // settled and unpicked: they pile
    const stacked = genImages().filter((n) => (n.data as GenImageData).stacked).map((n) => n.id);
    expect(stacked.sort()).toEqual([a.id, b.id, c.id].sort());
  });
});
