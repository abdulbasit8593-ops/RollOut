/**
 * The clip-timeline plugin (2026-09-16): the pure rules (which words belong
 * to a card, the ruler ticks, the fit zoom, the trim-handle clamp, the
 * follow scroll), activation through the REAL host (the canvas-bottom panel
 * and three commands), and ctl.seek driving the shared playhead.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub, eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { listPanels } from "../src/kernel/registry/ui";
import { canvasStore } from "../src/state/canvasStore";
import { usePlayhead } from "../src/inspector/liveEdit";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { manifest, activate } from "../src/plugins/clip-timeline";
import { CORE_PLUGINS } from "../src/plugins/registerCore";
import { useClipTimeline } from "../src/plugins/clip-timeline/store";
import { dragTrim, fitPxPerSec, followScroll, tickStep, wordAt, wordsFor, zoomAbout } from "../src/plugins/clip-timeline/model";
import "../src/canvas/nodeManifests";

const doc = (): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-ctl", name: "ctl", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
let live: ReturnType<typeof createPluginHost> | null = null;

function makeHost() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const host = createPluginHost({
    bus,
    hub: eventHub,
    runs: createRunRegistry({ hub: createEventHub() }),
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  live = host;
  return { bus, host };
}

const WORDS = [
  { text: "Hello", start: 0.1, end: 0.5 },
  { text: "there", start: 0.55, end: 0.9 },
];

beforeEach(() => {
  canvasStore.getState().loadDoc(doc());
  usePlayhead.getState().reset();
});
afterEach(async () => {
  await live?.deactivate("clip-timeline");
  live = null;
});

describe("the pure rules", () => {
  it("wordsFor: a card's own words, else the newest transcription that names it as sourceNodeId (duck-typed), else none", () => {
    const video = { id: "v", type: "asset", data: { kind: "video" } };
    const older = { id: "t1", type: "x.transcript", data: { sourceNodeId: "v", words: [{ text: "old", start: 0, end: 1 }], transcribedAt: 1 } };
    const newer = { id: "t2", type: "x.transcript", data: { sourceNodeId: "v", words: WORDS, transcribedAt: 2 } };
    const other = { id: "t3", type: "x.transcript", data: { sourceNodeId: "w", words: [{ text: "no", start: 0, end: 1 }] } };
    expect(wordsFor(video, [video, older, newer, other])).toBe(WORDS);
    expect(wordsFor({ id: "t2", type: "x.transcript", data: newer.data }, [])).toBe(WORDS);
    expect(wordsFor(video, [video, other])).toEqual([]);
    expect(wordsFor(video, [video, { id: "bad", type: "x", data: { sourceNodeId: "v", words: ["not", "words"] } }])).toEqual([]);
  });
  it("ticks grow with the zoom, the fit fills the viewport, the zoom about a cursor keeps its second, trims clamp, the follow scroll only moves when the playhead leaves", () => {
    expect(tickStep(600).major).toBe(0.25);
    expect(tickStep(2400).major).toBeCloseTo(1 / 30, 6);
    expect(tickStep(60).major).toBe(2);
    expect(tickStep(1).major).toBe(120); // 2 min × 1 px ≥ 64 px? no — 120 × 1 = 120 ≥ 64
    expect(fitPxPerSec(1024, 10)).toBe(100);
    expect(fitPxPerSec(0, 10)).toBe(60);
    expect(fitPxPerSec(1024, 100000)).toBe(4); // clamped
    const z = zoomAbout(100, 2, 300, 200); // the cursor sits at 5 s
    expect(z.pxPerSec).toBe(200);
    expect(z.scrollLeft).toBe(700); // 5 s × 200 − 300
    expect(dragTrim({ inSec: 1, outSec: 5 }, "in", 4.99, 8)).toEqual({ inSec: 4.95, outSec: 5 });
    expect(dragTrim({ inSec: 1, outSec: 5 }, "in", -2, 8).inSec).toBe(0);
    expect(dragTrim({ inSec: 1, outSec: 5 }, "out", 20, 8).outSec).toBe(8);
    expect(dragTrim({ inSec: 1, outSec: 5 }, "out", 0.5, 8).outSec).toBe(1.05);
    expect(wordAt(WORDS, 0.3)).toBe(0);
    expect(wordAt(WORDS, 0.93)).toBe(1); // grace
    expect(wordAt(WORDS, 2)).toBe(-1);
    expect(followScroll(100, 0, 500)).toBeNull();
    expect(followScroll(600, 0, 500)).toBe(600 - 500 / 3);
    expect(followScroll(10, 100, 500)).toBe(0);
  });
});

describe("the plugin through the host", () => {
  it("is a core plugin; activation adds the canvas-bottom panel and 3 commands; ctl.seek needs one selected video and drives the shared playhead; ctl.zoom fits by default", async () => {
    expect(CORE_PLUGINS.map((p) => p.manifest.id)).toContain("clip-timeline");
    const { bus, host } = makeHost();
    host.register(manifest, activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    expect(listPanels("canvas-bottom")).toMatchObject([{ id: "clip-timeline", pluginId: "clip-timeline" }]);
    for (const c of manifest.contributes.commands!) expect(bus.getSpec(c), c).toBeDefined();
    const r0 = await bus.dispatch("ctl.seek", { sec: 1 });
    expect(!r0.ok && r0.error.code).toBe("NOT_READY");
    canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: [...d.nodes, { id: "v", type: "asset", position: { x: 0, y: 0 }, selected: true, data: { kind: "video", status: "ready", name: "clip", path: "C:/clip.mp4", mediaDurationSec: 8 } } as never] }), { snapshot: false });
    const r1 = await bus.dispatch("ctl.seek", { sec: 20 });
    expect(r1.ok && (r1.value as { sec: number }).sec).toBe(8); // clamped to the clip
    expect(usePlayhead.getState().seek?.t).toBe(8);
    useClipTimeline.getState().setViewport(824);
    const z = await bus.dispatch("ctl.zoom", {});
    expect(z.ok && (z.value as { pxPerSec: number }).pxPerSec).toBe(100);
    const z2 = await bus.dispatch("ctl.zoom", { factor: 2 });
    expect(z2.ok && (z2.value as { pxPerSec: number }).pxPerSec).toBe(200);
    expect(useClipTimeline.getState().pxPerSec).toBe(200);
    const t = await bus.dispatch("ctl.toggle", { open: false });
    expect(t.ok && (t.value as { open: boolean }).open).toBe(false);
    expect((await bus.dispatch("ctl.toggle", {})).ok).toBe(true);
    expect(useClipTimeline.getState().open).toBe(true);
    await host.deactivate("clip-timeline");
    expect(listPanels("canvas-bottom")).toHaveLength(0);
    expect(bus.getSpec("ctl.seek")).toBeUndefined();
  });
});
