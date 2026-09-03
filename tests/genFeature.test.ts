/**
 * Exercises the generation graph logic end to end (Node environment: the
 * engine returns stub blobs instantly, object URLs are skipped).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasStore } from "../src/state/canvasStore";
import {
  deleteUnpicked,
  expandBatch,
  expandRefs,
  collapseRefs,
  generateImages,
  rearrange,
  refNodesOf,
  togglePick,
  newVideoFromMedia,
} from "../src/plugins/gen-kit/genFeature";
import type { FlowEdgeData, GenImageData } from "../src/types";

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

beforeEach(() => {
  canvasStore.getState().loadDoc(emptyDoc());
});

describe("generateImages", () => {
  it("creates <batch> preview nodes wired to the generator, then marks them ready", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3, prompt: "castor oil pack hero" });

    await generateImages(genId, { instant: true });

    const images = genImages();
    expect(images).toHaveLength(3);
    for (const img of images) {
      const d = img.data as GenImageData;
      expect(d.status).toBe("ready");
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

describe("rearrange", () => {
  it("♥ liked results stay expanded in a tidy non-overlapping column", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId, { instant: true });
    for (const n of genImages()) canvasStore.getState().updateNodeData(n.id, { liked: true });

    // scatter the results by hand
    canvasStore.getState().mutate((draft) => ({
      nodes: draft.nodes.map((n, i) =>
        n.type === "genImage" ? { ...n, position: { x: 5000 + i * 37, y: -900 + i * 311 } } : n,
      ),
      edges: draft.edges,
    }));

    rearrange([genId]);

    const nodes = genImages();
    expect(new Set(nodes.map((n) => n.position.x)).size).toBe(1); // one column
    expect(nodes.every((n) => !(n.data as GenImageData).stacked)).toBe(true);
    // strictly no overlap: each card starts below the previous one's bottom
    const sorted = [...nodes].sort((a, b) => a.position.y - b.position.y);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      expect(sorted[i].position.y).toBeGreaterThanOrEqual(prev.position.y + (prev.height as number));
    }
  });

  it("rearrange keeps everything expanded — no piles, every edge visible", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId, { instant: true });

    rearrange([genId]);

    expect(genImages().filter((n) => (n.data as GenImageData).stacked)).toHaveLength(0);
    const visible = canvasStore.getState().edges.filter((e) => e.source === genId && !e.hidden);
    expect(visible).toHaveLength(3);
    expect(visible.every((e) => (e.data as FlowEdgeData).countLabel === undefined)).toBe(true);
  });
});

describe("rearrange with multiple batches (regression)", () => {
  it("keeps batch columns separate, edge counts truthful, and is idempotent", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2 });
    await generateImages(genId, { instant: true });
    await generateImages(genId, { instant: true }); // second 2x batch

    rearrange([genId]);
    const snapshot1 = genImages().map((n) => ({ id: n.id, ...n.position }));
    rearrange([genId]); // clicking again must not move anything
    const snapshot2 = genImages().map((n) => ({ id: n.id, ...n.position }));
    expect(snapshot2).toEqual(snapshot1);

    // group by batch: batches keep separate columns, everything expanded
    const byBatch = new Map<string, typeof snapshot1>();
    for (const n of genImages()) {
      const b = (n.data as { batchId: string }).batchId;
      const list = byBatch.get(b) ?? [];
      list.push({ id: n.id, ...n.position });
      byBatch.set(b, list);
    }
    expect(byBatch.size).toBe(2);
    const columnXs = [...byBatch.values()].map((list) => Math.min(...list.map((p) => p.x)));
    expect(new Set(columnXs).size).toBe(2); // batches never share a column

    const edges = canvasStore.getState().edges.filter((e) => e.source === genId);
    expect(edges.every((e) => !e.hidden)).toBe(true);
    expect(genImages().every((n) => !(n.data as GenImageData).stacked)).toBe(true);
  });
});

describe("in-use results", () => {
  it("a result feeding another generator stays expanded and undimmed", async () => {
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 3 });
    await generateImages(genId, { instant: true });
    const consumed = genImages()[0];
    newVideoFromMedia(consumed.id); // image → videoGen frame source

    rearrange([genId]);

    const after = genImages().find((n) => n.id === consumed.id)!;
    expect((after.data as GenImageData).stacked).toBe(false);
    expect((after.data as GenImageData).dimmed).toBeFalsy();
    // everything expanded: every result edge visible, nothing stacked
    const edges = canvasStore.getState().edges.filter((e) => e.source === genId);
    expect(edges.every((e) => !e.hidden)).toBe(true);
    expect(genImages().every((n) => !(n.data as GenImageData).stacked)).toBe(true);
  });
});
