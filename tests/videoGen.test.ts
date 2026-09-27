/**
 * Video generation graph logic + the video-specific connection rules.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mediaScheduler } from "../src/media/mediaWiring";
import { PRIORITY } from "../src/kernel/media/scheduler";
import { peaksBytesJobKey } from "../src/media/jobs/peaksJob";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { canvasStore } from "../src/state/canvasStore";
import { generateVideos, slotEdgeOf } from "../src/plugins/gen-kit/genFeature";
import { isValidConnection } from "../src/canvas/edgeRules";
import { clampDuration } from "../src/plugins/gen-kit/catalog";
import type { FlowEdgeData, GenVideoData } from "../src/types";

function emptyDoc() {
  return {
    schemaVersion: 1 as const,
    id: "c-vtest",
    name: "vtest",
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    updatedAt: 0,
  };
}

const genVideos = () => canvasStore.getState().nodes.filter((n) => n.type === "genVideo");

/** Drop one fake ready image + one fake ready video asset on the canvas. */
function seedAssets() {
  const created = canvasStore.getState().addAssetPlaceholders(
    [
      { path: "/pic.png", name: "pic.png", ephemeral: false },
      { path: "/clip.mp4", name: "clip.mp4", ephemeral: false },
    ],
    { x: 0, y: 0 },
  );
  // the kinds came from the names (S5); the probes read both files
  for (const c of created) canvasStore.getState().updateNodeData(c.nodeId, { needsProbe: undefined });
  return { imageId: created[0].nodeId, videoId: created[1].nodeId };
}

beforeEach(() => {
  canvasStore.getState().loadDoc(emptyDoc());
  armNodeOutcomeSink(); // generation settles through the one terminal writer (initApp arms its sink in the app)
});
afterEach(() => configureNodeOutcomeSink(null));

describe("generateVideos", () => {
  it("creates <batch> preview nodes carrying the model + duration, then settles them done with clip + poster", async () => {
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { batch: 2, durationSec: 6, prompt: "castor pack demo" });

    await generateVideos(genId, { instant: true });

    const vids = genVideos();
    expect(vids).toHaveLength(2);
    for (const v of vids) {
      const d = v.data as GenVideoData;
      expect(d).not.toHaveProperty("status");
      expect(d.lastRun).toMatchObject({ status: "done", kind: "gen.video" });
      expect(d.durationSec).toBe(6);
      expect(d.blobKey).toBeTruthy();
      expect(d.posterKey).toBeTruthy();
      const edge = canvasStore.getState().edges.find((e) => e.source === genId && e.target === v.id);
      expect((edge!.data as FlowEdgeData).kind).toBe("result");
      expect((edge!.data as FlowEdgeData).deletable).toBe(false);
    }
  });

  it("each new clip declares ONE background peaks need from the bytes in hand (owner gen:<card>), keyed on its blob", async () => {
    const declare = vi.spyOn(mediaScheduler, "declare");
    try {
      const genId = canvasStore.getState().addGenNode("videoGen", { x: 0, y: 0 });
      canvasStore.getState().updateNodeData(genId, { batch: 2, durationSec: 6, prompt: "peaks" });
      await generateVideos(genId, { instant: true });
      const vids = genVideos();
      expect(vids).toHaveLength(2);
      for (const v of vids) {
        const calls = declare.mock.calls.filter(([owner]) => owner === `gen:${v.id}`);
        expect(calls).toHaveLength(1);
        const [, specs, priority] = calls[0];
        expect(priority).toBe(PRIORITY.background);
        expect(specs.map((s) => s.key)).toEqual([peaksBytesJobKey({ src: "blob", key: `genvid:${v.id}` })]);
        expect((specs[0].params as { bytes?: unknown }).bytes).toBeInstanceOf(Blob); // the clip's bytes ride the need (no file a worker could stream)
      }
    } finally {
      declare.mockRestore();
    }
  });
});

describe("video connection rules", () => {
  it("frame slots accept images, never videos", () => {
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 500, y: 0 });
    const { imageId, videoId } = seedAssets();
    const nodes = canvasStore.getState().nodes;
    expect(isValidConnection({ source: imageId, target: genId, sourceHandle: "out", targetHandle: "frameFirst" }, nodes)).toBe(true);
    expect(isValidConnection({ source: videoId, target: genId, sourceHandle: "out", targetHandle: "frameFirst" }, nodes)).toBe(false);
  });

  it("video refs are legal ONLY on Omni Flash in Ingredients mode", () => {
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 500, y: 0 });
    const { videoId } = seedAssets();

    // born as the ONE default (veo-3-1, P6.3b) in FRAMES mode → videos rejected on the ref input
    let nodes = canvasStore.getState().nodes;
    expect(isValidConnection({ source: videoId, target: genId, sourceHandle: "out", targetHandle: "ref" }, nodes)).toBe(false);

    // Ingredients mode alone is not enough on the default model
    canvasStore.getState().updateNodeData(genId, { mode: "ingredients" });
    nodes = canvasStore.getState().nodes;
    expect(isValidConnection({ source: videoId, target: genId, sourceHandle: "out", targetHandle: "ref" }, nodes)).toBe(false);

    // Omni Flash + Ingredients: legal
    canvasStore.getState().updateNodeData(genId, { videoModel: "omni-flash" });
    nodes = canvasStore.getState().nodes;
    expect(isValidConnection({ source: videoId, target: genId, sourceHandle: "out", targetHandle: "ref" }, nodes)).toBe(true);

    // back to Veo 3.1: refused again
    canvasStore.getState().updateNodeData(genId, { videoModel: "veo-3-1" });
    nodes = canvasStore.getState().nodes;
    expect(isValidConnection({ source: videoId, target: genId, sourceHandle: "out", targetHandle: "ref" }, nodes)).toBe(false);
  });

  it("a new frame-slot connection replaces the previous one", async () => {
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 700, y: 0 });
    const { imageId } = seedAssets();
    const second = canvasStore.getState().addAssetPlaceholders(
      [{ path: "/pic2.png", name: "pic2.png", ephemeral: false }],
      { x: 0, y: 400 },
    );
    canvasStore.getState().updateNodeData(second[0].nodeId, { needsProbe: undefined });

    canvasStore.getState().onConnect({ source: imageId, target: genId, sourceHandle: "out", targetHandle: "frameFirst" });
    await Promise.resolve(); // flush the edge-created microtask
    canvasStore.getState().onConnect({ source: second[0].nodeId, target: genId, sourceHandle: "out", targetHandle: "frameFirst" });
    await Promise.resolve();

    const slot = slotEdgeOf(genId, "first");
    expect(slot?.source).toBe(second[0].nodeId);
    const slotEdges = canvasStore
      .getState()
      .edges.filter((e) => e.target === genId && (e.data as FlowEdgeData).slot === "first");
    expect(slotEdges).toHaveLength(1);
  });
});

describe("duration clamping", () => {
  it("clamps 10s down when switching Omni → Veo", () => {
    expect(clampDuration("veo-3-1", 10)).toBe(8);
    expect(clampDuration("omni-flash", 10)).toBe(10);
    expect(clampDuration("veo-3-1", 6)).toBe(6);
  });
});
