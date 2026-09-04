/**
 * FP1-4 — the Navigator's three commands on the real core registry:
 * nav.search (the selector's haystacks, canvas order), nav.select (replace /
 * add / toggle, never a snapshot, NOT_FOUND on a ghost), nav.focusNode (the
 * pendingFocus door view.revealNode uses).
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore } from "../src/state/canvasStore";
import { useApp } from "../src/state/appStore";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import { SCHEMA_VERSION } from "../src/types";
import "../src/canvas/nodeManifests";

const IMG = generatorTypeId("image")!; // armed by tests/setup.ts
const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const at = { x: 0, y: 0 };
const doc = () => ({
  schemaVersion: SCHEMA_VERSION,
  id: "c-nav",
  name: "nav",
  nodes: [
    { id: "g1", type: IMG, position: at, data: { prompt: "sunset over the drone harbour", model: "m", aspect: "1:1", batch: 1 } },
    { id: "c1", type: "genImage", position: at, data: { status: "ready", genId: "g1", batchId: "b", seq: 1, prompt: "sunset over the drone harbour", model: "m", aspect: "1:1", name: "" } },
    { id: "a", type: "asset", position: at, data: { kind: "image", status: "ready", name: "Beach.png", path: "C:/Beach.png" } },
    { id: "t", type: "text", position: at, data: { text: "drone shot list" } },
  ],
  edges: [{ id: "e1", source: "g1", target: "c1", type: "flow", data: { kind: "result", deletable: false } }],
  viewport: { x: 0, y: 0, zoom: 1 },
  updatedAt: 0,
});
const selected = () => canvasStore.getState().nodes.filter((n) => n.selected).map((n) => n.id);

beforeEach(() => {
  canvasStore.getState().loadDoc(doc() as never);
  useApp.getState().setPendingFocus(null);
});

describe("nav.search", () => {
  it("answers ids in canvas order for every-term matches; an empty query matches nothing", async () => {
    expect(await bus.dispatch("nav.search", { query: "drone" })).toMatchObject({ ok: true, value: { nodeIds: ["g1", "c1", "t"] } });
    expect(await bus.dispatch("nav.search", { query: "beach.PNG" })).toMatchObject({ ok: true, value: { nodeIds: ["a"] } });
    expect(await bus.dispatch("nav.search", { query: "drone list" })).toMatchObject({ ok: true, value: { nodeIds: ["t"] } });
    expect(await bus.dispatch("nav.search", { query: "" })).toMatchObject({ ok: true, value: { nodeIds: [] } });
  });
});

describe("nav.select", () => {
  it("replace / add / toggle change the selection without a snapshot; a ghost id is NOT_FOUND", async () => {
    const p0 = canvasStore.getState().past.length;
    expect(await bus.dispatch("nav.select", { nodeIds: ["c1"] })).toMatchObject({ ok: true, value: { selected: ["c1"] } });
    expect(await bus.dispatch("nav.select", { nodeIds: ["a"], mode: "add" })).toMatchObject({ ok: true, value: { selected: ["c1", "a"] } });
    expect(await bus.dispatch("nav.select", { nodeIds: ["c1", "t"], mode: "toggle" })).toMatchObject({ ok: true, value: { selected: ["a", "t"] } });
    expect(await bus.dispatch("nav.select", { nodeIds: ["g1"], mode: "replace" })).toMatchObject({ ok: true, value: { selected: ["g1"] } });
    expect(selected()).toEqual(["g1"]);
    expect(canvasStore.getState().past.length).toBe(p0); // selection never snapshots
    const r = await bus.dispatch("nav.select", { nodeIds: ["ghost"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_FOUND");
    expect(selected()).toEqual(["g1"]); // untouched by the refusal
  });
});

describe("nav.focusNode", () => {
  it("stamps pendingFocus (the canvas glides + selects) and switches to the canvas view; a ghost id is NOT_FOUND", async () => {
    useApp.getState().setView("docs");
    expect((await bus.dispatch("nav.focusNode", { nodeId: "a" })).ok).toBe(true);
    expect(useApp.getState().pendingFocus).toEqual({ key: "id", value: "a" });
    expect(useApp.getState().view).toBe("canvas");
    const r = await bus.dispatch("nav.focusNode", { nodeId: "ghost" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_FOUND");
  });
});
