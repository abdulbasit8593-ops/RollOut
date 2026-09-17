/**
 * FP1-2 — the Inspector's seven commands on the REAL core registry: schema
 * bounds from editSchema, video-only refusals, one snapshot per real change,
 * the rename round-trip (generators AND notes, the Library twin), the tab
 * state, fullscreen — and the I19 gesture test on a createCanvasStore() of
 * its own: fifty live steps make no undo entry, the commit makes exactly one,
 * and undo restores the PRE-gesture value (a node that already had a trim).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore, createCanvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { useLiveEdit } from "../src/inspector/liveEdit";
import { renameNode, setSpeed, setTrim } from "../src/inspector/nodeEdits";
import { registerAdjustTab, registerInspectorSection, resetInspectorSections, sectionsFor } from "../src/kernel/registry/inspectorSections";
import { getNodeType, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { SCHEMA_VERSION } from "../src/types";
import "../src/canvas/nodeManifests";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const at = { x: 0, y: 0 };
const VIDEO = { id: "v", type: "genVideo", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", videoModel: "m", durationSec: 8, name: "clip", blobKey: "genvid:v" } };
const IMAGE = { id: "i", type: "genImage", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "9:16", name: "pic", blobKey: "genimg:i" } };
const GEN = { id: "g", type: "flow.videoGen", position: at, data: { prompt: "a calm sea" } };
const NOTE = { id: "t", type: "text", position: at, data: { text: "first line\nmore" } };
const QUEUED = { id: "q", type: "genVideo", position: at, data: { status: "queued", genId: "g", batchId: "b", seq: 2, prompt: "p", videoModel: "m", durationSec: 8, name: "q" } };
const ASSET = { id: "a", type: "asset", position: at, data: { kind: "video", status: "ready", name: "b.mp4", path: "C:/b.mp4", durationSec: 12 } };
const NOPROBE = { id: "np", type: "asset", position: at, data: { kind: "video", status: "ready", name: "x.mp4", path: "C:/x.mp4" } }; // no known length yet
const doc = (nodes: unknown[]) => ({ schemaVersion: SCHEMA_VERSION, id: "c-insp", name: "insp", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

const data = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!.data as Record<string, unknown>;
const past = () => canvasStore.getState().past.length;
const fail = async (name: string, params: unknown) => {
  const r = await bus.dispatch(name, params);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
};

beforeEach(() => {
  canvasStore.getState().loadDoc(doc([VIDEO, IMAGE, GEN, NOTE, QUEUED, ASSET, NOPROBE]) as never);
  useApp.setState({ fullscreen: null, inspectorTab: "edit", adjustTab: null, inspectorSub: false, adjustOpen: false, inspectorOpen: false });
  useLiveEdit.getState().clearLive();
  resetInspectorSections();
});

describe("the roster", () => {
  it("all seven are agentVisible; the data-changing three are undo:internal, the state ones undo:none", () => {
    for (const n of ["node.rename", "trim.set", "speed.set", "inspector.setTab", "inspector.setAdjustTab", "media.fullscreen", "media.exitFullscreen"]) expect(bus.getSpec(n)!.agentVisible, n).toBe(true);
    for (const n of ["node.rename", "trim.set", "speed.set"]) expect(bus.getSpec(n)!.undo, n).toBe("internal");
    for (const n of ["inspector.setTab", "inspector.setAdjustTab", "media.fullscreen", "media.exitFullscreen"]) expect(bus.getSpec(n)!.undo, n).toBe("none");
    expect(bus.getSpec("canvas.renameNode")!.undo).toBe("internal"); // delegates to the same body now
  });

  it("guard: the flow.videoGen manifest is ARMED and its out port is kernel-owned — the reason a generator is not media (not a missing manifest)", () => {
    expect(getNodeType("flow.videoGen")?.ports.some((p) => p.direction === "out" && p.system)).toBe(true);
  });
});

describe("trim.set", () => {
  it("stores a window, snapshots once per real change, clamps Out to the clip, and a whole-clip window clears the trim", async () => {
    const p0 = past();
    expect(await bus.dispatch("trim.set", { nodeId: "v", inSec: 1, outSec: 4 })).toMatchObject({ ok: true, value: { trim: { inSec: 1, outSec: 4 } } });
    expect(data("v").trim).toEqual({ inSec: 1, outSec: 4 });
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("trim.set", { nodeId: "v", inSec: 1, outSec: 4 }); // same value — no snapshot
    expect(past()).toBe(p0 + 1);
    expect(await bus.dispatch("trim.set", { nodeId: "v", inSec: 1, outSec: 20 })).toMatchObject({ ok: true, value: { trim: { inSec: 1, outSec: 8 } } }); // clamped to durationSec
    expect(await bus.dispatch("trim.set", { nodeId: "v", inSec: 0, outSec: 8 })).toMatchObject({ ok: true, value: { trim: null } });
    expect("trim" in data("v")).toBe(false); // absent = whole clip, never an undefined key
    expect(past()).toBe(p0 + 3);
    // a video ASSET is a video too (manifest-driven, not a type literal)
    expect((await bus.dispatch("trim.set", { nodeId: "a", inSec: 2, outSec: 5 })).ok).toBe(true);
    expect(data("a").trim).toEqual({ inSec: 2, outSec: 5 });
  });

  it("the commit clears ONLY its own node's live override; a new gesture on another node replaces the override", async () => {
    useLiveEdit.getState().setLive("a", { speed: 2 });
    await bus.dispatch("trim.set", { nodeId: "v", inSec: 2, outSec: 3 });
    expect(useLiveEdit.getState().live).toEqual({ nodeId: "a", speed: 2 }); // the other node's gesture is untouched
    useLiveEdit.getState().setLive("v", { trim: { inSec: 1, outSec: 2 } });
    expect(useLiveEdit.getState().live).toEqual({ nodeId: "v", trim: { inSec: 1, outSec: 2 } }); // one node at a time
    await bus.dispatch("trim.set", { nodeId: "v", inSec: 1, outSec: 2 });
    expect(useLiveEdit.getState().live).toBeNull();
  });

  it("a clip whose length is unknown stores the window verbatim (finite only); a REAL length shorter than the requested one wins", async () => {
    expect(await bus.dispatch("trim.set", { nodeId: "np", inSec: 0, outSec: 3 })).toMatchObject({ ok: true, value: { trim: { inSec: 0, outSec: 3 } } }); // never "whole clip" without a length
    expect((await fail("trim.set", { nodeId: "np", inSec: 0, outSec: Infinity })).code).toBe("BAD_PARAMS");
    canvasStore.getState().updateNodeData("v", { mediaDurationSec: 3.5 }); // the preview learned the real length
    expect(await bus.dispatch("trim.set", { nodeId: "v", inSec: 0, outSec: 3.5 })).toMatchObject({ ok: true, value: { trim: null } }); // the whole (real) clip
    expect(await bus.dispatch("trim.set", { nodeId: "v", inSec: 1, outSec: 8 })).toMatchObject({ ok: true, value: { trim: { inSec: 1, outSec: 3.5 } } }); // Out clamps to the REAL length
    expect((await fail("trim.set", { nodeId: "v", inSec: 3.49, outSec: 3.5 })).code).toBe("BAD_PARAMS"); // In at the real end
  });

  it("refuses the schema's violations and non-videos with the right codes", async () => {
    expect((await fail("trim.set", { nodeId: "v", inSec: 5, outSec: 2 })).code).toBe("BAD_PARAMS");
    expect((await fail("trim.set", { nodeId: "v", inSec: -1, outSec: 2 })).code).toBe("BAD_PARAMS");
    expect((await fail("trim.set", { nodeId: "v", inSec: 7.99, outSec: 8 })).code).toBe("BAD_PARAMS"); // In at the very end
    expect((await fail("trim.set", { nodeId: "i", inSec: 0, outSec: 1 })).code).toBe("UNSUPPORTED_NODE");
    expect((await fail("trim.set", { nodeId: "g", inSec: 0, outSec: 1 })).code).toBe("UNSUPPORTED_NODE");
    expect((await fail("trim.set", { nodeId: "ghost", inSec: 0, outSec: 1 })).code).toBe("NOT_FOUND");
  });
});

describe("speed.set", () => {
  it("stores a multiplier, 1× clears it, bounds (incl. NaN / Infinity) and video-only hold", async () => {
    const p0 = past();
    expect(await bus.dispatch("speed.set", { nodeId: "v", speed: 2 })).toMatchObject({ ok: true, value: { speed: 2 } });
    expect(data("v").speed).toBe(2);
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("speed.set", { nodeId: "v", speed: 2 });
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("speed.set", { nodeId: "v", speed: 1 });
    expect("speed" in data("v")).toBe(false);
    expect((await fail("speed.set", { nodeId: "v", speed: 0.05 })).code).toBe("BAD_PARAMS");
    expect((await fail("speed.set", { nodeId: "v", speed: 9 })).code).toBe("BAD_PARAMS");
    expect((await fail("speed.set", { nodeId: "v", speed: Number.NaN })).code).toBe("BAD_PARAMS");
    expect((await fail("speed.set", { nodeId: "v", speed: Number.POSITIVE_INFINITY })).code).toBe("BAD_PARAMS");
    expect((await fail("speed.set", { nodeId: "i", speed: 2 })).code).toBe("UNSUPPORTED_NODE");
    expect("speed" in data("v")).toBe(false); // nothing above leaked in
  });
});

describe("node.rename", () => {
  it("sets the override with one snapshot, ignores a no-op, clears it with an empty name on a generator, and undo restores", async () => {
    const p0 = past();
    expect(await bus.dispatch("node.rename", { nodeId: "g", name: "  Sea  " })).toMatchObject({ ok: true, value: { name: "Sea", changed: true } });
    expect(data("g").name).toBe("Sea");
    expect(past()).toBe(p0 + 1);
    expect(await bus.dispatch("node.rename", { nodeId: "g", name: "Sea" })).toMatchObject({ ok: true, value: { changed: false } });
    expect(past()).toBe(p0 + 1);
    expect(await bus.dispatch("node.rename", { nodeId: "g", name: "" })).toMatchObject({ ok: true, value: { name: null, changed: true } });
    expect("name" in data("g")).toBe(false);
    expect(past()).toBe(p0 + 2);
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect(data("g").name).toBe("Sea"); // the override before the clear
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect("name" in data("g")).toBe(false); // and before the rename
  });

  it("a NOTE clears its override too (its name derives from the first line again) and undo puts it back", async () => {
    const p0 = past();
    expect(await bus.dispatch("node.rename", { nodeId: "t", name: "Brief" })).toMatchObject({ ok: true, value: { name: "Brief", changed: true } });
    expect(await bus.dispatch("node.rename", { nodeId: "t", name: "" })).toMatchObject({ ok: true, value: { name: null, changed: true } });
    expect("name" in data("t")).toBe(false);
    expect(past()).toBe(p0 + 2);
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect(data("t").name).toBe("Brief");
  });

  it("a media/result card cannot be left nameless; canvas.renameNode delegates to the same body", async () => {
    expect((await fail("node.rename", { nodeId: "v", name: "   " })).code).toBe("BAD_PARAMS");
    expect(data("v").name).toBe("clip");
    const p0 = past();
    expect((await bus.dispatch("canvas.renameNode", { nodeId: "v", name: "Clip 2" })).ok).toBe(true);
    expect(data("v").name).toBe("Clip 2");
    expect(past()).toBe(p0 + 1);
  });

  it("a rename follows to the Library twin (made through librarifyNode — the Inspector's Send-to-Library body); a no-op rename never overwrites the twin", async () => {
    const { getStorage } = await import("../src/storage/storage");
    await getStorage().setPoster("genvid:v", new Blob(["clip bytes v"], { type: "video/webm" }));
    const { useLibrary } = await import("../src/plugins/library/libraryStore");
    await useLibrary.getState().init();
    // FP1-6: the Library is a plugin — core mirrors renames through the seam its activation fills; fill it as activate() would
    const { setLibraryAccess } = await import("../src/state/libraryAccess");
    setLibraryAccess({ store: useLibrary, useItemSrc: () => null, EmbedView: null, takeScreenshot: async () => {} });
    const { librarifyNode } = await import("../src/plugins/library/librarify");
    const libId = await librarifyNode(canvasStore.getState().nodes.find((n) => n.id === "v")!);
    expect(libId).toMatch(/^br_/);
    expect(data("v").libraryItemId).toBe(libId); // the node remembers its twin
    expect(useLibrary.getState().items[libId!].name).toBe("clip");
    expect((await bus.dispatch("node.rename", { nodeId: "v", name: "Renamed take" })).ok).toBe(true);
    expect(useLibrary.getState().items[libId!].name).toBe("Renamed take"); // the twin followed
    useLibrary.getState().updateItem(libId!, { name: "Hand-edited in the Library" });
    expect(await bus.dispatch("node.rename", { nodeId: "v", name: "Renamed take" })).toMatchObject({ ok: true, value: { changed: false } });
    expect(useLibrary.getState().items[libId!].name).toBe("Hand-edited in the Library"); // a no-op rename touches nothing
    expect((await bus.dispatch("node.rename", { nodeId: "a", name: "No twin" })).ok).toBe(true); // a node without a twin renames without throwing
  });
});

describe("FP3-1: the three-aside Inspector and the screenshot", () => {
  it("setTab opens the subpanel on that tab; toggleSub / toggleAdjust flip or force; reveal opens the Inspector alone (sub=false) or with the subpanel (sub=true)", async () => {
    expect((await bus.dispatch("inspector.setTab", { tab: "details" })).ok).toBe(true);
    expect(useApp.getState()).toMatchObject({ inspectorTab: "details", inspectorSub: true });
    await bus.dispatch("inspector.toggleSub", {});
    expect(useApp.getState().inspectorSub).toBe(false);
    await bus.dispatch("inspector.toggleSub", { open: true });
    expect(useApp.getState().inspectorSub).toBe(true);
    await bus.dispatch("inspector.toggleAdjust", {});
    expect(useApp.getState().adjustOpen).toBe(true);
    await bus.dispatch("inspector.toggleAdjust", { open: false });
    expect(useApp.getState().adjustOpen).toBe(false);
    await bus.dispatch("inspector.toggleSub", { open: false });
    expect((await bus.dispatch("inspector.reveal", { sub: false })).ok).toBe(true); // a single click on a card: the block stays as it was (2026-09-17)
    expect(useApp.getState()).toMatchObject({ inspectorOpen: true, inspectorSub: false });
    await bus.dispatch("inspector.reveal", { sub: true }); // a double click expands it
    expect(useApp.getState()).toMatchObject({ inspectorOpen: true, inspectorSub: true });
    for (const n of ["inspector.toggleSub", "inspector.toggleAdjust", "inspector.reveal"]) expect(bus.getSpec(n)).toMatchObject({ agentVisible: true, undo: "none" });
  });

  it("the Adjust section lives on the registry's adjust tab (the Adjust panel), never in the Edit subpanel", async () => {
    await import("../src/inspector/register");
    const { listInspectorSections } = await import("../src/kernel/registry/inspectorSections");
    // the import above evaluated register.ts against the registry reset in beforeEach — the core sections are the real ones
    expect(listInspectorSections().find((s) => s.id === "adjust")?.tab).toBe("adjust");
    expect(sectionsFor({ id: "v", type: "asset", data: { kind: "video", status: "ready" } }, "edit").map((s) => s.id)).toEqual([]); // 2026-09-16: the core Edit tab retired
    expect(sectionsFor({ id: "v", type: "asset", data: { kind: "video", status: "ready" } }, "adjust").map((s) => s.id)).toEqual(["adjust", "speed"]);
    expect(() => registerInspectorSection({ id: "x", tab: "grade" as never, order: 0, appliesTo: { predicate: () => true }, title: "x", component: {} })).toThrow();
  });

  it("media.screenshot: a video card without a mounted preview is NOT_READY (the frame comes from what the user sees); an image is UNSUPPORTED_NODE; a ghost NOT_FOUND", async () => {
    expect((await fail("media.screenshot", { nodeId: "v" })).code).toBe("NOT_READY");
    expect((await fail("media.screenshot", { nodeId: "i" })).code).toBe("UNSUPPORTED_NODE"); // an image
    expect((await fail("media.screenshot", { nodeId: "ghost" })).code).toBe("NOT_FOUND");
    expect(bus.getSpec("media.screenshot")).toMatchObject({ agentVisible: true, undo: "internal", availableWhen: "canvasOpen" });
    const { registerPreviewVideo, previewVideoFor, resetPreviewVideos } = await import("../src/media/previewVideos");
    const insp = { readyState: 0 } as unknown as HTMLVideoElement;
    const fs = { readyState: 0 } as unknown as HTMLVideoElement;
    registerPreviewVideo("v", "canvas.inspector", insp);
    registerPreviewVideo("v", "canvas.fullscreen", fs);
    expect(previewVideoFor("v")?.el).toBe(fs); // the newest surface wins
    registerPreviewVideo("v", "canvas.fullscreen", null); // the viewer unmounts → the Inspector's element is uncovered
    expect(previewVideoFor("v")?.el).toBe(insp);
    expect((await fail("media.screenshot", { nodeId: "v" })).message).toContain("still loading"); // mounted but not decoded yet
    resetPreviewVideos();
  });
});

describe("inspector.setTab / inspector.setAdjustTab / media.fullscreen / media.exitFullscreen", () => {
  it("tab state is plain UI state; an unregistered adjust tab is NOT_FOUND naming the registered ones (or none)", async () => {
    expect((await bus.dispatch("inspector.setTab", { tab: "details" })).ok).toBe(true);
    expect(useApp.getState().inspectorTab).toBe("details");
    expect((await fail("inspector.setTab", { tab: "grade" })).code).toBe("BAD_PARAMS");
    const empty = await fail("inspector.setAdjustTab", { tab: "basic" });
    expect(empty.code).toBe("NOT_FOUND");
    expect(empty.detail).toContain("none");
    registerAdjustTab({ id: "basic", title: "Basic", order: 0, component: {} });
    expect((await bus.dispatch("inspector.setAdjustTab", { tab: "basic" })).ok).toBe(true);
    expect(useApp.getState().adjustTab).toBe("basic");
    const e = await fail("inspector.setAdjustTab", { tab: "curves" });
    expect(e.code).toBe("NOT_FOUND");
    expect(e.detail).toContain("basic");
  });

  it("fullscreen opens READY media only (a node target, not a src), a second open replaces the first, and exit reports whether anything was open", async () => {
    expect(await bus.dispatch("media.fullscreen", { nodeId: "v" })).toMatchObject({ ok: true, value: { nodeId: "v" } });
    expect(useApp.getState().fullscreen).toEqual({ nodeId: "v" });
    expect((await bus.dispatch("media.fullscreen", { nodeId: "a" })).ok).toBe(true);
    expect(useApp.getState().fullscreen).toEqual({ nodeId: "a" }); // replaced, not stacked
    expect(await bus.dispatch("media.exitFullscreen", {})).toMatchObject({ ok: true, value: { closed: true } });
    expect(useApp.getState().fullscreen).toBeNull();
    expect(await bus.dispatch("media.exitFullscreen", {})).toMatchObject({ ok: true, value: { closed: false } });
    expect((await fail("media.fullscreen", { nodeId: "g" })).code).toBe("UNSUPPORTED_NODE"); // a generator
    expect((await fail("media.fullscreen", { nodeId: "q" })).code).toBe("UNSUPPORTED_NODE"); // still generating
    expect((await fail("media.fullscreen", { nodeId: "t" })).code).toBe("UNSUPPORTED_NODE"); // a note
    expect((await fail("media.fullscreen", { nodeId: "ghost" })).code).toBe("NOT_FOUND");
  });

  it("a PLUGIN media node type (a non-system video out port) gets the video sections AND fullscreen — decided from its manifest, never a type literal", async () => {
    registerNodeType({
      id: "weather.clip",
      name: "Weather clip",
      category: "media",
      ports: [{ id: "out", dataType: "video", direction: "out", capacity: "many", label: "Clip" }],
      defaults: {},
      agent: { description: "a plugin's video node" },
      ui: { component: "WeatherClipNode" },
    });
    try {
      registerInspectorSection({ id: "trim-speed", tab: "edit", order: 0, appliesTo: { dataTypes: ["video"] }, title: "Trim & speed", component: {} });
      const clip = { id: "w", type: "weather.clip", position: at, data: { blobKey: "genvid:w", durationSec: 5 } };
      canvasStore.getState().mutate((d) => ({ nodes: [...d.nodes, clip as never], edges: d.edges }), { snapshot: false });
      expect(sectionsFor({ id: "w", type: "weather.clip", data: clip.data }, "edit").map((s) => s.id)).toEqual(["trim-speed"]);
      expect((await bus.dispatch("trim.set", { nodeId: "w", inSec: 1, outSec: 3 })).ok).toBe(true); // video-only says yes
      expect((await bus.dispatch("media.fullscreen", { nodeId: "w" })).ok).toBe(true); // no status field = showable once it has media
      canvasStore.getState().updateNodeData("w", { status: "queued" });
      expect((await fail("media.fullscreen", { nodeId: "w" })).code).toBe("UNSUPPORTED_NODE"); // a status it does declare is honoured
    } finally {
      unregisterNodeType("weather.clip");
    }
  });
});

describe("I19 — one drag = one snapshot (a createCanvasStore() of its own)", () => {
  it("fifty live steps leave the store and its history untouched; the commit is exactly one past entry; undo restores the PRE-gesture value", async () => {
    const store = createCanvasStore();
    const before = { inSec: 2, outSec: 6 };
    store.getState().loadDoc(doc([{ ...VIDEO, data: { ...VIDEO.data, trim: before, speed: 2 } }]) as never);
    const p0 = store.getState().past.length;
    const dataOf = () => store.getState().nodes[0].data as { trim?: unknown; speed?: unknown };
    for (let i = 1; i <= 50; i++) useLiveEdit.getState().setLive("v", { trim: { inSec: i / 50, outSec: 8 } }); // onInput ×50
    expect(store.getState().past.length).toBe(p0);
    expect(dataOf().trim).toEqual(before); // the store never saw the drag
    expect(useLiveEdit.getState().live).toEqual({ nodeId: "v", trim: { inSec: 1, outSec: 8 } });
    setTrim("v", { inSec: 1, outSec: 8 }, store); // onCommit → the command body
    useLiveEdit.getState().clearLive("v");
    expect(store.getState().past.length).toBe(p0 + 1);
    expect(dataOf().trim).toEqual({ inSec: 1, outSec: 8 });
    store.getState().undo();
    expect(dataOf().trim).toEqual(before); // the value from BEFORE the gesture, not the post-drag one
    store.getState().redo();
    expect(dataOf().trim).toEqual({ inSec: 1, outSec: 8 });
    // the same for speed (2 → 3 → undo → 2) and for a rename
    for (let i = 1; i <= 50; i++) useLiveEdit.getState().setLive("v", { speed: 1 + i / 25 });
    expect(store.getState().past.length).toBe(p0 + 1);
    expect(dataOf().speed).toBe(2);
    setSpeed("v", 3, store);
    expect(store.getState().past.length).toBe(p0 + 2);
    store.getState().undo();
    expect(dataOf().speed).toBe(2);
    store.getState().redo();
    renameNode("v", "Take 1", store);
    expect(store.getState().past.length).toBe(p0 + 3);
    expect(canvasStore.getState().nodes.find((n) => n.id === "v")!.data.name).toBe("clip"); // the app singleton never saw any of it
    // and the real commit path clears the override: through the bus, on the app store
    useLiveEdit.getState().setLive("v", { speed: 4 });
    expect((await bus.dispatch("speed.set", { nodeId: "v", speed: 4 })).ok).toBe(true);
    expect(useLiveEdit.getState().live).toBeNull();
  });
});
