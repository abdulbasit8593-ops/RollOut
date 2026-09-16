/**
 * FP1-3 — the five adjust.* commands on the REAL core registry: the deep-
 * partial patch validated whole, identity stored as nothing, one snapshot per
 * real change, media-only, reset by group, the bypasses, copy/paste with ONE
 * snapshot for a multi-node paste, undo round-trips — and I19 for a grade
 * slider on a private createCanvasStore(): fifty live steps, zero entries.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore, createCanvasStore } from "../src/state/canvasStore";
import { useLiveEdit } from "../src/inspector/liveEdit";
import { clearAdjustClipboard, setAdjust } from "../src/inspector/nodeEdits";
import { DEFAULT_ADJUST, defaultAdjust, mergeAdjust, type AdjustParams } from "../src/media/grade/schema";
import { SCHEMA_VERSION } from "../src/types";
import "../src/canvas/nodeManifests";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const at = { x: 0, y: 0 };
const VIDEO = { id: "v", type: "genVideo", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", videoModel: "m", durationSec: 8, name: "clip", blobKey: "genvid:v" } };
const IMAGE = { id: "i", type: "genImage", position: at, data: { status: "ready", genId: "g", batchId: "b", seq: 1, prompt: "p", model: "m", aspect: "9:16", name: "pic", blobKey: "genimg:i" } };
const ASSET = { id: "a", type: "asset", position: at, data: { kind: "image", status: "ready", name: "a.png", path: "C:/a.png" } };
const GEN = { id: "g", type: "flow.videoGen", position: at, data: { prompt: "p" } };
const NOTE = { id: "t", type: "text", position: at, data: { text: "hi" } };
const doc = (nodes: unknown[]) => ({ schemaVersion: SCHEMA_VERSION, id: "c-grade", name: "grade", nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

const data = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!.data as { adjust?: AdjustParams };
const past = () => canvasStore.getState().past.length;
const fail = async (name: string, params: unknown) => {
  const r = await bus.dispatch(name, params);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
};

beforeEach(() => {
  canvasStore.getState().loadDoc(doc([VIDEO, IMAGE, ASSET, GEN, NOTE]) as never);
  useLiveEdit.getState().clearLive();
  clearAdjustClipboard();
});

describe("the roster", () => {
  it("five commands, all agentVisible; the four that change data are undo:internal, copy is none", () => {
    for (const n of ["adjust.set", "adjust.reset", "adjust.setEnabled", "adjust.copy", "adjust.paste"]) expect(bus.getSpec(n)!.agentVisible, n).toBe(true);
    for (const n of ["adjust.set", "adjust.reset", "adjust.setEnabled", "adjust.paste"]) expect(bus.getSpec(n)!.undo, n).toBe("internal");
    expect(bus.getSpec("adjust.copy")!.undo).toBe("none");
  });
});

describe("adjust.set", () => {
  it("merges a deep-partial patch over the stored grade, snapshots once per real change, and stores NOTHING for identity", async () => {
    const p0 = past();
    const r = await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 20 } } });
    expect(r.ok).toBe(true);
    expect(data("v").adjust?.color).toEqual({ temp: 20, tint: 0, saturation: 0 });
    expect(data("v").adjust?.lightness.exposure).toBe(0); // the rest is the default
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 20 } } }); // same value — no snapshot
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { hsl: { enabled: true, ranges: { blue: { saturation: -40 } } } } });
    expect(data("v").adjust?.color.temp).toBe(20); // a later patch keeps earlier values
    expect(data("v").adjust?.hsl.ranges.blue.saturation).toBe(-40);
    expect(data("v").adjust?.hsl.ranges.red.saturation).toBe(0);
    expect(past()).toBe(p0 + 2);
    expect(await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 0 }, hsl: { enabled: false, ranges: { blue: { saturation: 0 } } } } })).toMatchObject({ ok: true, value: { adjust: null } });
    expect("adjust" in data("v")).toBe(false); // back to identity = the key leaves
    expect(past()).toBe(p0 + 3);
  });

  it("refuses out-of-range values, unknown keys and non-media nodes with the right codes; a refusal that reaches the body still ends the gesture", async () => {
    // the bus validates params BEFORE the body runs — an out-of-range patch never reaches the handler (sliders never send one; only an agent could)
    expect((await fail("adjust.set", { nodeId: "v", patch: { color: { temp: 101 } } })).code).toBe("BAD_PARAMS");
    expect((await fail("adjust.set", { nodeId: "v", patch: { effects: { fade: -1 } } })).code).toBe("BAD_PARAMS");
    expect((await fail("adjust.set", { nodeId: "v", patch: { colour: { temp: 1 } } })).code).toBe("BAD_PARAMS");
    useLiveEdit.getState().setLive("g", { adjust: mergeAdjust(defaultAdjust(), { color: { temp: 5 } }) });
    expect((await fail("adjust.set", { nodeId: "g", patch: { color: { temp: 1 } } })).code).toBe("UNSUPPORTED_NODE");
    expect(useLiveEdit.getState().live).toBeNull(); // the body refused — the live override is cleared all the same
    expect((await fail("adjust.set", { nodeId: "t", patch: { color: { temp: 1 } } })).code).toBe("UNSUPPORTED_NODE");
    expect((await fail("adjust.set", { nodeId: "ghost", patch: { color: { temp: 1 } } })).code).toBe("NOT_FOUND");
    expect((await bus.dispatch("adjust.set", { nodeId: "a", patch: { lightness: { exposure: 10 } } })).ok).toBe(true); // an image ASSET is media too
    expect((await bus.dispatch("adjust.set", { nodeId: "i", patch: { lightness: { exposure: 10 } } })).ok).toBe(true);
    // review N1: a NESTED typo is BAD_PARAMS at the bus, never a silent no-op
    expect((await fail("adjust.set", { nodeId: "v", patch: { lightness: { exposur: 3 } } })).code).toBe("BAD_PARAMS");
    expect((await fail("adjust.set", { nodeId: "v", patch: { hsl: { ranges: { blu: { hue: 5 } } } } })).code).toBe("BAD_PARAMS");
    expect((await fail("adjust.set", { nodeId: "v", patch: { lut: { intensity: 50 } } })).code).toBe("BAD_PARAMS"); // reserved
  });

  it("the successful commit clears the live override; a stored grade in another KEY ORDER equals the same values (no spurious undo step); a malformed stored grade reads as identity and every command still works", async () => {
    useLiveEdit.getState().setLive("v", { adjust: mergeAdjust(defaultAdjust(), { color: { temp: 5 } }) });
    expect((await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 5 } } })).ok).toBe(true);
    expect(useLiveEdit.getState().live).toBeNull();
    // review N2: an older / hand-written document stores the same values with the keys in another order
    const reordered = { ...mergeAdjust(defaultAdjust(), { color: { saturation: 5 } }), color: { saturation: 5, tint: 0, temp: 0 } };
    canvasStore.getState().loadDoc(doc([{ ...VIDEO, data: { ...VIDEO.data, adjust: reordered } }]) as never);
    const p0 = past();
    expect(await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { saturation: 5 } } })).toMatchObject({ ok: true });
    expect(past()).toBe(p0); // the same grade — no write, no snapshot
    // review N3: half a shape on disk (a hand edit) reads as identity; reset clears it, set builds on identity
    canvasStore.getState().loadDoc(doc([{ ...VIDEO, data: { ...VIDEO.data, adjust: { enabled: true, hsl: { ranges: {} } } } }]) as never);
    expect(await bus.dispatch("adjust.reset", { nodeId: "v" })).toMatchObject({ ok: true, value: { adjust: null } });
    expect("adjust" in data("v")).toBe(false); // the malformed bytes are gone once the user writes the default
    canvasStore.getState().loadDoc(doc([{ ...VIDEO, data: { ...VIDEO.data, adjust: { enabled: true, hsl: { ranges: {} } } } }]) as never);
    const r = await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 7 } } });
    expect(r.ok).toBe(true);
    expect(data("v").adjust?.color).toEqual({ temp: 7, tint: 0, saturation: 0 });
    expect(data("v").adjust?.hsl.ranges.red).toEqual({ hue: 0, saturation: 0, brightness: 0 }); // a full grade again
  });
});

describe("adjust.reset / adjust.setEnabled", () => {
  it("resets one group (its enable flag kept) or everything; the bypasses flip without losing values", async () => {
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 20 }, lightness: { contrast: 30 }, hsl: { enabled: true, ranges: { red: { hue: 50 } } } } });
    const p0 = past();
    await bus.dispatch("adjust.reset", { nodeId: "v", group: "color" });
    expect(data("v").adjust?.color.temp).toBe(0);
    expect(data("v").adjust?.lightness.contrast).toBe(30);
    expect(past()).toBe(p0 + 1);
    await bus.dispatch("adjust.reset", { nodeId: "v", group: "hsl" });
    expect(data("v").adjust?.hsl.ranges.red.hue).toBe(0);
    expect(data("v").adjust?.hsl.enabled).toBe(true); // the flag is kept
    await bus.dispatch("adjust.setEnabled", { nodeId: "v", section: "adjust", enabled: false });
    expect(data("v").adjust?.enabled).toBe(false);
    expect(data("v").adjust?.lightness.contrast).toBe(30); // values survive the bypass
    await bus.dispatch("adjust.setEnabled", { nodeId: "v", section: "adjust", enabled: false }); // no-op
    expect(past()).toBe(p0 + 3);
    await bus.dispatch("adjust.setEnabled", { nodeId: "v", section: "hsl", enabled: false }); // the HSL bypass
    expect(data("v").adjust?.hsl.enabled).toBe(false);
    expect(data("v").adjust?.enabled).toBe(false); // the other flag untouched
    expect(past()).toBe(p0 + 4);
    await bus.dispatch("adjust.setEnabled", { nodeId: "v", section: "adjust", enabled: true });
    await bus.dispatch("adjust.reset", { nodeId: "v", group: "lightness" }); // the last non-zero value goes…
    expect("adjust" in data("v")).toBe(false); // …and every value is 0 with the default flags again → nothing stored
    expect(past()).toBe(p0 + 6);
    await bus.dispatch("adjust.reset", { nodeId: "v", group: "effects" }); // a no-op on nothing
    expect(past()).toBe(p0 + 6);
    expect(await bus.dispatch("adjust.reset", { nodeId: "v" })).toMatchObject({ ok: true, value: { adjust: null } });
    expect("adjust" in data("v")).toBe(false);
    expect((await fail("adjust.reset", { nodeId: "g" })).code).toBe("UNSUPPORTED_NODE");
  });
});

describe("adjust.copy / adjust.paste", () => {
  it("paste applies the copied grade to every media node named with ONE snapshot, skips nodes that already carry it, and refuses an empty clipboard", async () => {
    expect((await fail("adjust.paste", { nodeIds: ["i"] })).code).toBe("EMPTY_CLIPBOARD"); // nothing copied yet
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { saturation: 40 } } });
    expect(await bus.dispatch("adjust.copy", { nodeId: "v" })).toMatchObject({ ok: true, value: { adjust: { color: { saturation: 40 } } } });
    const p0 = past();
    expect(await bus.dispatch("adjust.paste", { nodeIds: ["i", "a", "v"] })).toMatchObject({ ok: true, value: { applied: 2 } }); // v already has it
    expect(data("i").adjust?.color.saturation).toBe(40);
    expect(data("a").adjust?.color.saturation).toBe(40);
    expect(past()).toBe(p0 + 1); // one action, one snapshot, two nodes
    expect(await bus.dispatch("adjust.paste", { nodeIds: ["i", "a"] })).toMatchObject({ ok: true, value: { applied: 0 } }); // every target already carries it
    expect(past()).toBe(p0 + 1); // …so no snapshot either
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect("adjust" in data("i")).toBe(false);
    expect("adjust" in data("a")).toBe(false);
    expect((await fail("adjust.paste", { nodeIds: ["g"] })).code).toBe("UNSUPPORTED_NODE");
    // copying identity and pasting it CLEARS the target's grade
    await bus.dispatch("adjust.copy", { nodeId: "a" });
    expect(await bus.dispatch("adjust.paste", { nodeIds: ["v"] })).toMatchObject({ ok: true, value: { applied: 1, adjust: null } });
    expect("adjust" in data("v")).toBe(false);
  });
});

describe("adjust.copy with paths (2026-09-17: one parameter at a time)", () => {
  it("copies only the named parameters (several copies add up) and pastes them OVER each target's own grade, one snapshot for the batch", async () => {
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 20, saturation: 40 }, hsl: { ranges: { blue: { hue: -15 } } } } });
    await bus.dispatch("adjust.set", { nodeId: "i", patch: { lightness: { exposure: 30 } } });
    expect(await bus.dispatch("adjust.copy", { nodeId: "v", paths: ["color.temp"] })).toMatchObject({ ok: true, value: { clipboard: ["color.temp"] } });
    expect(await bus.dispatch("adjust.copy", { nodeId: "v", paths: ["hsl.ranges.blue.hue"] })).toMatchObject({ ok: true, value: { clipboard: ["color.temp", "hsl.ranges.blue.hue"] } });
    const p0 = past();
    expect(await bus.dispatch("adjust.paste", { nodeIds: ["i", "a"] })).toMatchObject({ ok: true, value: { applied: 2 } });
    expect(data("i").adjust).toMatchObject({ color: { temp: 20, saturation: 0 }, lightness: { exposure: 30 }, hsl: { ranges: { blue: { hue: -15 } } } }); // its own exposure kept, the saturation NOT copied
    expect(data("a").adjust?.color.temp).toBe(20);
    expect(past()).toBe(p0 + 1);
    expect((await fail("adjust.copy", { nodeId: "v", paths: ["color.temperature"] })).code).toBe("BAD_PARAMS");
  });
});

describe("undo + I19 for a grade slider", () => {
  it("undo walks the grade back through each commit; fifty live steps on a private store make no entry and the commit exactly one", async () => {
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 20 } } });
    await bus.dispatch("adjust.set", { nodeId: "v", patch: { color: { temp: 60 } } });
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect(data("v").adjust?.color.temp).toBe(20);
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    expect("adjust" in data("v")).toBe(false);
    const store = createCanvasStore();
    store.getState().loadDoc(doc([{ ...VIDEO, data: { ...VIDEO.data, adjust: mergeAdjust(defaultAdjust(), { color: { temp: 10 } }) } }]) as never);
    const p0 = store.getState().past.length;
    const gradeOf = () => (store.getState().nodes[0].data as { adjust?: AdjustParams }).adjust;
    for (let i = 1; i <= 50; i++) useLiveEdit.getState().setLive("v", { adjust: mergeAdjust(gradeOf() ?? DEFAULT_ADJUST, { color: { temp: 10 + i } }) });
    expect(store.getState().past.length).toBe(p0);
    expect(gradeOf()?.color.temp).toBe(10); // the store never saw the drag
    setAdjust("v", { color: { temp: 60 } }, store); // onCommit
    useLiveEdit.getState().clearLive("v");
    expect(store.getState().past.length).toBe(p0 + 1);
    expect(gradeOf()?.color.temp).toBe(60);
    store.getState().undo();
    expect(gradeOf()?.color.temp).toBe(10); // the PRE-gesture value
  });
});
