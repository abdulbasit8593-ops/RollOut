/**
 * FP1-2 — the Inspector's seven commands on the REAL core registry: schema
 * bounds from editSchema, video-only refusals, one snapshot per real change,
 * the rename round-trip, the tab state, fullscreen — and the I19 gesture test
 * on a createCanvasStore() of its own: fifty live steps make no undo entry,
 * the commit makes exactly one, and undo restores the pre-gesture value.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore, createCanvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { useLiveEdit } from "../src/inspector/liveEdit";
import { renameNode, setSpeed, setTrim } from "../src/inspector/nodeEdits";
import { registerAdjustTab, resetInspectorSections } from "../src/kernel/registry/inspectorSections";
import { SCHEMA_VERSION } from "../src/types";
import "../src/canvas/nodeManifests";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const at = { x: 0, y: 0 };
const VIDEO = { id: "v", type: "genVideo", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", videoModel: "m", durationSec: 8, name: "clip", blobKey: "genvid:v" } };
const IMAGE = { id: "i", type: "genImage", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "9:16", name: "pic", blobKey: "genimg:i" } };
const GEN = { id: "g", type: "flow.videoGen", position: at, data: { prompt: "a calm sea" } };
const QUEUED = { id: "q", type: "genVideo", position: at, data: { status: "queued", genId: "g", batchId: "b", seq: 2, prompt: "p", videoModel: "m", durationSec: 8, name: "q" } };
const ASSET = { id: "a", type: "asset", position: at, data: { kind: "video", status: "ready", name: "b.mp4", path: "C:/b.mp4", durationSec: 12 } };
const doc = (nodes: unknown[]) => ({ schemaVersion: SCHEMA_VERSION, id: "c-insp", name: "insp", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

const data = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!.data as Record<string, unknown>;
const past = () => canvasStore.getState().past.length;
const fail = async (name: string, params: unknown) => {
  const r = await bus.dispatch(name, params);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
};

beforeEach(() => {
  canvasStore.getState().loadDoc(doc([VIDEO, IMAGE, GEN, QUEUED, ASSET]) as never);
  useApp.setState({ fullscreen: null, inspectorTab: "edit", adjustTab: null });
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
    // the live override is cleared by the commit
    useLiveEdit.getState().setLive("v", { trim: { inSec: 2, outSec: 3 } });
    await bus.dispatch("trim.set", { nodeId: "v", inSec: 2, outSec: 3 });
    expect(useLiveEdit.getState().live).toBeNull();
    // a video ASSET is a video too (manifest-driven, not a type literal)
    expect((await bus.dispatch("trim.set", { nodeId: "a", inSec: 2, outSec: 5 })).ok).toBe(true);
    expect(data("a").trim).toEqual({ inSec: 2, outSec: 5 });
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
  it("stores a multiplier, 1× clears it, bounds and video-only hold", async () => {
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
    expect((await fail("speed.set", { nodeId: "i", speed: 2 })).code).toBe("UNSUPPORTED_NODE");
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

  it("a media/result card cannot be left nameless; canvas.renameNode delegates to the same body", async () => {
    expect((await fail("node.rename", { nodeId: "v", name: "   " })).code).toBe("BAD_PARAMS");
    expect(data("v").name).toBe("clip");
    const p0 = past();
    expect((await bus.dispatch("canvas.renameNode", { nodeId: "v", name: "Clip 2" })).ok).toBe(true);
    expect(data("v").name).toBe("Clip 2");
    expect(past()).toBe(p0 + 1);
  });
});

describe("inspector.setTab / inspector.setAdjustTab / media.fullscreen / media.exitFullscreen", () => {
  it("tab state is plain UI state; an unregistered adjust tab is NOT_FOUND naming the registered ones", async () => {
    expect((await bus.dispatch("inspector.setTab", { tab: "details" })).ok).toBe(true);
    expect(useApp.getState().inspectorTab).toBe("details");
    expect((await fail("inspector.setTab", { tab: "grade" })).code).toBe("BAD_PARAMS");
    registerAdjustTab({ id: "basic", title: "Basic", order: 0, component: {} });
    expect((await bus.dispatch("inspector.setAdjustTab", { tab: "basic" })).ok).toBe(true);
    expect(useApp.getState().adjustTab).toBe("basic");
    const e = await fail("inspector.setAdjustTab", { tab: "curves" });
    expect(e.code).toBe("NOT_FOUND");
    expect(e.detail).toContain("basic");
  });

  it("fullscreen opens READY media only (a node target, not a src), and exit reports whether anything was open", async () => {
    expect(await bus.dispatch("media.fullscreen", { nodeId: "v" })).toMatchObject({ ok: true, value: { nodeId: "v" } });
    expect(useApp.getState().fullscreen).toEqual({ nodeId: "v" });
    expect(await bus.dispatch("media.exitFullscreen", {})).toMatchObject({ ok: true, value: { closed: true } });
    expect(useApp.getState().fullscreen).toBeNull();
    expect(await bus.dispatch("media.exitFullscreen", {})).toMatchObject({ ok: true, value: { closed: false } });
    expect((await fail("media.fullscreen", { nodeId: "g" })).code).toBe("UNSUPPORTED_NODE"); // a generator
    expect((await fail("media.fullscreen", { nodeId: "q" })).code).toBe("UNSUPPORTED_NODE"); // still generating
    expect((await fail("media.fullscreen", { nodeId: "ghost" })).code).toBe("NOT_FOUND");
    expect((await bus.dispatch("media.fullscreen", { nodeId: "a" })).ok).toBe(true); // a ready asset
  });
});

describe("I19 — one drag = one snapshot (a createCanvasStore() of its own)", () => {
  it("fifty live steps leave the store and its history untouched; the commit is exactly one past entry; undo restores the pre-gesture value", () => {
    const store = createCanvasStore();
    store.getState().loadDoc(doc([VIDEO]) as never);
    const p0 = store.getState().past.length;
    const trimOf = () => (store.getState().nodes[0].data as { trim?: unknown }).trim;
    for (let i = 1; i <= 50; i++) useLiveEdit.getState().setLive("v", { trim: { inSec: i / 50, outSec: 8 } }); // onInput ×50
    expect(store.getState().past.length).toBe(p0);
    expect(trimOf()).toBeUndefined();
    expect(useLiveEdit.getState().live).toEqual({ nodeId: "v", trim: { inSec: 1, outSec: 8 } });
    setTrim("v", { inSec: 1, outSec: 8 }, store); // onCommit → the command body
    useLiveEdit.getState().clearLive("v");
    expect(store.getState().past.length).toBe(p0 + 1);
    expect(trimOf()).toEqual({ inSec: 1, outSec: 8 });
    store.getState().undo();
    expect(trimOf()).toBeUndefined(); // the value from BEFORE the gesture, not the post-drag one
    store.getState().redo();
    expect(trimOf()).toEqual({ inSec: 1, outSec: 8 });
    // the same for speed and for a rename
    for (let i = 1; i <= 50; i++) useLiveEdit.getState().setLive("v", { speed: 1 + i / 25 });
    expect(store.getState().past.length).toBe(p0 + 1);
    setSpeed("v", 3, store);
    expect(store.getState().past.length).toBe(p0 + 2);
    renameNode("v", "Take 1", store);
    expect(store.getState().past.length).toBe(p0 + 3);
    expect(canvasStore.getState().nodes.find((n) => n.id === "v")!.data.name).toBe("clip"); // the app singleton never saw any of it
  });
});
