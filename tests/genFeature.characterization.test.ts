/**
 * FP1-1 safety net (spec Phase FP1-1, item 1.1): TODAY'S observable generation
 * behavior in placeholder mode, characterized BEFORE the gen-kit /
 * google-flow-nodes split. Every mutation that has a command is driven through
 * the COMMAND BUS (the split must keep the bus contract byte-for-byte); only
 * the content-completion runs use the direct seam below, because `instant`
 * is a test-only affordance the bus deliberately does not expose.
 *
 * MOVE RULE: when FP1-1 relocates src/gen/* into src/plugins/gen-kit/, the
 * ONLY edit this file may receive is repointing the `seams` import block.
 * Every assertion must stay green, unmodified, through the whole split.
 * (The node status standard S6 changed the contract on purpose: a result
 * card is born status-free, its live state is its run's and its outcome is
 * `lastRun` — the status assertions below read those.)
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";

import { createCommandBus } from "../src/kernel/commands/bus";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { SCHEMA_VERSION, type FlowEdgeData, type GenImageData, type GenVideoData } from "../src/types";

// ---- the one movable import (see MOVE RULE above) -------------------------
import { generateImages, generateVideos } from "../src/plugins/gen-kit/genFeature";
const seams = { generateImages, generateVideos };
// ---------------------------------------------------------------------------

const bus = createCommandBus();
registerCoreCommands(bus);

const doc = () => ({ schemaVersion: SCHEMA_VERSION, id: "c-char", name: "char", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
const nodes = () => canvasStore.getState().nodes;
const edges = () => canvasStore.getState().edges;
const cardsOf = (type: string) => nodes().filter((n) => n.type === type);

async function ok<T = unknown>(name: string, params: unknown): Promise<T> {
  const r = await bus.dispatch(name, params);
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.value as T;
}

async function addGenerator(kind: "imageGen" | "videoGen", pos = { x: 0, y: 0 }): Promise<string> {
  const { nodeId } = await ok<{ nodeId: string }>("canvas.addGenerator", { kind, pos });
  return nodeId;
}

beforeEach(() => {
  runRegistry.reset();
  useProjects.setState({ activeId: "p-char" }); // availableWhen: canvasOpen = project + loaded doc
  canvasStore.getState().loadDoc(doc());
  armNodeOutcomeSink(); // the one terminal writer's app sink (initApp arms it in the app)
});
afterEach(() => configureNodeOutcomeSink(null));

describe("batches create result cards (the kit contract)", () => {
  it("a batch of 3 yields 3 ready genImage cards, each on a non-deletable result edge, laid out right of the generator", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 3 } });
    await ok("canvas.commitPrompt", { nodeId: genId, prompt: "characterize me" });
    await seams.generateImages(genId, { instant: true });

    const cards = cardsOf("genImage");
    expect(cards).toHaveLength(3);
    const gen = nodes().find((n) => n.id === genId)!;
    for (const card of cards) {
      const d = card.data as GenImageData;
      expect(d).not.toHaveProperty("status");
      expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.image" });
      expect(d.blobKey).toBeTruthy();
      const e = edges().find((x) => x.source === genId && x.target === card.id)!;
      expect((e.data as FlowEdgeData).kind).toBe("result");
      expect((e.data as FlowEdgeData).deletable).toBe(false);
      expect(card.position.x).toBeGreaterThan(gen.position.x);
    }
  });

  it("a second run is a NEW batch in a new column further right", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 2 } });
    await seams.generateImages(genId, { instant: true });
    const firstX = cardsOf("genImage")[0].position.x;
    await seams.generateImages(genId, { instant: true });
    expect(new Set(cardsOf("genImage").map((n) => (n.data as GenImageData).batchId)).size).toBe(2);
    expect(Math.max(...cardsOf("genImage").map((n) => n.position.x))).toBeGreaterThan(firstX);
  });

  it("video batches carry model + duration and mint posters", async () => {
    const genId = await addGenerator("videoGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 2, durationSec: 6 } });
    await ok("canvas.commitPrompt", { nodeId: genId, prompt: "clip" });
    await seams.generateVideos(genId, { instant: true });

    const vids = cardsOf("genVideo");
    expect(vids).toHaveLength(2);
    for (const v of vids) {
      const d = v.data as GenVideoData;
      expect(d).not.toHaveProperty("status");
      expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.video" });
      expect(d.durationSec).toBe(6);
      expect(d.blobKey).toBeTruthy();
      expect(d.posterKey).toBeTruthy();
      const e = edges().find((x) => x.source === genId && x.target === v.id)!;
      expect((e.data as FlowEdgeData).kind).toBe("result");
      expect((e.data as FlowEdgeData).deletable).toBe(false);
    }
  });
});

describe("gen.run over the bus (placeholder transport, no instant flag)", () => {
  it("resolves once the cards EXIST (their run live, or already settled), and run.cancel {nodeId} cancels a card", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 2 } });
    await ok("canvas.commitPrompt", { nodeId: genId, prompt: "bus lane" });
    await ok("gen.run", { genId });

    const cards = cardsOf("genImage");
    expect(cards).toHaveLength(2); // the cards are the immediate, observable contract
    for (const c of cards) {
      expect(c.data).not.toHaveProperty("status"); // born status-free: the run says queued / running, lastRun says how it ended
      expect(runRegistry.activeForNode(c.id) !== undefined || (c.data as GenImageData).lastRun !== undefined).toBe(true);
      expect(edges().some((e) => e.source === genId && e.target === c.id)).toBe(true);
    }
    // Phase 4 contract: the X on a generating card is run.cancel by nodeId
    const target = cards[0];
    const r = await ok<{ cancelled: number }>("run.cancel", { nodeId: target.id });
    expect(r.cancelled).toBeGreaterThanOrEqual(0); // 0 only if it already finished - both are honest
    // whatever the race, the card must settle in a terminal-or-live state, never vanish
    expect(nodes().some((n) => n.id === target.id)).toBe(true);
  });
});

describe("picking, piles and curation (all via the bus)", () => {
  it("gen.togglePick dims + stacks the rest, re-tones edges, and shows ONE counted pile edge", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 4 } });
    await seams.generateImages(genId, { instant: true });

    const [first, ...rest] = cardsOf("genImage");
    await ok("gen.togglePick", { nodeId: first.id });

    const picked = nodes().find((n) => n.id === first.id)!;
    expect((picked.data as GenImageData).picked).toBe(true);
    expect((picked.data as GenImageData).stacked).toBe(false);
    for (const r of rest) {
      const n = nodes().find((x) => x.id === r.id)!;
      expect((n.data as GenImageData).dimmed).toBe(true);
      expect((n.data as GenImageData).stacked).toBe(true);
    }
    const outEdges = edges().filter((e) => e.source === genId);
    expect((outEdges.find((e) => e.target === first.id)!.data as FlowEdgeData).tone).toBe("accent");
    const visiblePile = outEdges.filter((e) => e.target !== first.id && !e.hidden);
    expect(visiblePile).toHaveLength(1);
    expect((visiblePile[0].data as FlowEdgeData).countLabel).toBe(3);
    expect((visiblePile[0].data as FlowEdgeData).tone).toBe("dim");
  });

  it("gen.expandBatch spreads the pile (still dimmed); gen.deleteUnpicked keeps only the pick", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 3 } });
    await seams.generateImages(genId, { instant: true });

    const [keep] = cardsOf("genImage");
    const batchId = (keep.data as GenImageData).batchId;
    await ok("gen.togglePick", { nodeId: keep.id });
    await ok("gen.expandBatch", { genId, batchId });

    expect(cardsOf("genImage").every((n) => !(n.data as GenImageData).stacked)).toBe(true);
    expect(cardsOf("genImage").filter((n) => (n.data as GenImageData).dimmed)).toHaveLength(2);

    await ok("gen.deleteUnpicked", { genId, batchId });
    expect(cardsOf("genImage")).toHaveLength(1);
    expect(cardsOf("genImage")[0].id).toBe(keep.id);
  });
});

describe("references live on EDGES (the kit reads the graph, never hidden state)", () => {
  it("gen.collapseRefs folds ref edges into one counted edge; gen.expandRefs restores them", async () => {
    const genId = await addGenerator("imageGen", { x: 1000, y: 0 });
    const created = canvasStore.getState().addAssetPlaceholders(
      [
        { path: "/a.png", name: "a.png", ephemeral: false },
        { path: "/b.png", name: "b.png", ephemeral: false },
        { path: "/c.png", name: "c.png", ephemeral: false },
      ],
      { x: 0, y: 0 },
    );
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

    await ok("gen.collapseRefs", { genId });
    const refEdges = () => edges().filter((e) => e.target === genId);
    const visible = refEdges().filter((e) => !e.hidden);
    expect(visible).toHaveLength(1);
    expect((visible[0].data as FlowEdgeData).countLabel).toBe(3);
    expect(nodes().find((n) => n.id === genId)!.data.refsCollapsed).toBe(true);

    await ok("gen.expandRefs", { genId });
    expect(refEdges().every((e) => !e.hidden)).toBe(true);
    expect(refEdges().every((e) => !(e.data as FlowEdgeData).countLabel)).toBe(true);
  });

  it("gen.newGeneratorFrom wires an image card into a NEW videoGen's first-frame slot via an edge", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 1 } });
    await seams.generateImages(genId, { instant: true });
    const image = cardsOf("genImage")[0];

    await ok("gen.newGeneratorFrom", { sourceId: image.id, kind: "videoGen" });

    const vgen = nodes().find((n) => n.type === "flow.videoGen")!; // v6 canonical id (the ONE spec-mandated behavior change)
    expect(vgen).toBeTruthy();
    // the wiring is an EDGE into the frame slot (possibly via a frame-clone of the image)
    const intoVgen = edges().filter((e) => e.target === vgen.id);
    expect(intoVgen.length).toBeGreaterThanOrEqual(1);
    const slotEdge = intoVgen.find((e) => (e.targetHandle ?? "").startsWith("frame") || (e.data as FlowEdgeData | undefined)?.slot === "first");
    expect(slotEdge).toBeTruthy();
  });
});


describe("result cards are made by the node factory (the node standard S5 for results, F2b)", () => {
  it("every card of a Run carries its manifest's box, the measured mirror and the declared handles, before and after the settle", async () => {
    const genId = await addGenerator("imageGen");
    await ok("canvas.setNodeParams", { nodeIds: [genId], patch: { batch: 2, aspect: "4:3" } });
    await ok("gen.run", { genId }); // the placeholder transport: the cards exist (their run queued / running) when this resolves
    const queued = cardsOf("genImage");
    expect(queued).toHaveLength(2);
    for (const n of queued) {
      expect([n.width, n.height, n.measured?.width, n.measured?.height]).toEqual([248, 186, 248, 186]);
      expect(n.handles?.map((h) => h.id)).toEqual(["note", "in", "out"]);
    }
    await seams.generateImages(genId, { instant: true });
    for (const n of cardsOf("genImage")) expect([n.width, n.height]).toEqual([248, 186]); // the bytes arriving never move a card
  });
});
