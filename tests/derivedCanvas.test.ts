/**
 * A canvas DRAWN FROM A PLAN (the harness's core change 1, FR-CMP-02): a document that carries
 * `derivedFrom { planId, section?, builtAt }` is the plan's drawing. Every `structural` command (one that
 * adds or removes cards or arrows) is refused there with DERIVED_CANVAS; moving, selecting and data edits
 * stay free. The canvas store backstops it: outside `withDerivedWrite`, a write that changes the set of node
 * ids or edge ids throws and writes nothing. The builder writes such a canvas through `upsertDerivedCanvas`;
 * an imported or duplicated canvas is a free canvas again.
 */
import "fake-indexeddb/auto";
import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { DERIVED_CANVAS_MESSAGE } from "../src/kernel/protocol/errors";
import { canvasStore, createCanvasStore, defaultGenData, isDerivedCanvasOpen, withDerivedWrite } from "../src/state/canvasStore";
import { duplicateActiveCanvas, importCanvasDoc, switchToCanvas, upsertDerivedCanvas } from "../src/state/controller";
import { packCanvasJson, parseCanvasJson } from "../src/canvas/canvasJson";
import { useProjects } from "../src/projects/projectsStore";
import { useApp } from "../src/state/appStore";
import { getStorage } from "../src/storage/storage";
import { SCHEMA_VERSION, type CanvasDoc, type DerivedFrom } from "../src/types";

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const FROM: DerivedFrom = { planId: "plan_1", section: "B", builtAt: 1 };
const img = (): Node => ({ id: "img", type: "asset", position: { x: 0, y: 0 }, data: { kind: "image", name: "a.png", path: "/a.png" } });
const gen = (): Node => ({ id: "gen", type: "flow.videoGen", position: { x: 500, y: 0 }, data: defaultGenData("flow.videoGen") });
const frameEdge = (): Edge => ({ id: "e1", source: "img", sourceHandle: "out", target: "gen", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } });
const docOf = (over: Partial<CanvasDoc> = {}): CanvasDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id: "c-plan",
  name: "Body",
  projectId: "p",
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [img(), gen()],
  edges: [],
  updatedAt: 0,
  ...over,
});
const st = () => canvasStore.getState();
const byId = (id: string) => st().nodes.find((n) => n.id === id)!;
const CONNECT = { source: "img", target: "gen", sourceHandle: "out", targetHandle: "frameFirst" };

/** a project with these canvases stored, listed and the first one open */
async function projectWith(name: string, docs: (projectId: string) => CanvasDoc[]): Promise<string> {
  const p = useProjects.getState();
  const projectId = (await p.createProject(name, "Ai UGC"))!;
  p.openProject(projectId);
  const storage = getStorage();
  const all = docs(projectId);
  for (const d of all) await storage.saveCanvas(d);
  await storage.setIndex({ order: all.map((d) => d.id), activeId: all[0].id });
  useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === projectId), all[0].id);
  st().loadDoc((await storage.loadCanvas(all[0].id))!);
  return projectId;
}

describe("a canvas drawn from a plan refuses structure commands", () => {
  it("FR-CMP-02: a structure command on a derived canvas is refused with DERIVED_CANVAS", async () => {
    st().loadDoc(docOf({ derivedFrom: FROM }));
    for (const [name, params] of [
      ["canvas.addTextNote", { pos: { x: 0, y: 300 } }],
      ["canvas.connect", CONNECT],
    ] as const) {
      const r = await bus.dispatch(name, params);
      expect(r, name).toMatchObject({ ok: false, error: { code: "DERIVED_CANVAS", message: DERIVED_CANVAS_MESSAGE } });
    }
    expect(st().nodes).toHaveLength(2);
    expect(st().edges).toHaveLength(0);
    expect(st().past).toHaveLength(0); // refused at the bus, before the body: no empty undo step
  });

  it("FR-CMP-02: moving and selecting stay free on a derived canvas", async () => {
    st().loadDoc(docOf({ derivedFrom: FROM }));
    // React Flow's drag (frames, then the end) and a click
    st().onNodesChange([{ type: "position", id: "img", position: { x: 40, y: 50 }, dragging: true }]);
    st().onNodesChange([{ type: "position", id: "img", position: { x: 60, y: 70 }, dragging: false }]);
    st().onNodesChange([{ type: "select", id: "gen", selected: true }]);
    expect(byId("img").position).toEqual({ x: 60, y: 70 });
    expect(byId("gen").selected).toBe(true);
    // the same through the bus
    expect((await bus.dispatch("canvas.selectAll")).ok).toBe(true);
    expect(await bus.dispatch("canvas.nudgeSelection", { dx: 10, dy: 0 })).toMatchObject({ ok: true, value: { moved: 2 } });
    expect(byId("img").position).toEqual({ x: 70, y: 70 });
    expect(st().nodes).toHaveLength(2);
  });

  it("FR-CMP-02: the store refuses a node-set change outside withDerivedWrite and allows it inside", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    const caught = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (err) {
        return err;
      }
      return undefined;
    };
    s().loadDoc(docOf({ derivedFrom: FROM, edges: [frameEdge()] }));
    const nodes = s().nodes;
    // outside: a card added or an arrow removed throws DERIVED_CANVAS and writes nothing
    expect(caught(() => s().addTextNode({ x: 0, y: 0 }))).toMatchObject({ code: "DERIVED_CANVAS", message: DERIVED_CANVAS_MESSAGE });
    expect(() => store.setState({ edges: [] })).toThrow(DERIVED_CANVAS_MESSAGE);
    expect(s().nodes).toBe(nodes);
    expect(s().edges).toHaveLength(1);
    // position, selection, measurement, data and edge-data writes are never refused
    s().onNodesChange([{ type: "position", id: "img", position: { x: 5, y: 5 }, dragging: false }]);
    s().onNodesChange([{ type: "dimensions", id: "img", dimensions: { width: 10, height: 10 } }]);
    s().onEdgesChange([{ type: "select", id: "e1", selected: true }]);
    s().updateNodeData("gen", { prompt: "kept" });
    store.setState({ edges: s().edges.map((e) => ({ ...e, data: { ...e.data, tone: "accent" } })) });
    expect(s().nodes.find((n) => n.id === "img")!.position).toEqual({ x: 5, y: 5 });
    expect(s().nodes.find((n) => n.id === "gen")!.data).toMatchObject({ prompt: "kept" });
    expect(s().edges[0].data).toMatchObject({ tone: "accent" });
    // inside (re-entrant): allowed — and still allowed after an inner call returns
    withDerivedWrite(() => {
      withDerivedWrite(() => s().addTextNode({ x: 0, y: 0 }));
      s().addTextNode({ x: 100, y: 100 });
    });
    expect(s().nodes).toHaveLength(4);
    // a throw inside still closes the door
    expect(() =>
      withDerivedWrite(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(() => store.setState({ edges: [] })).toThrow(DERIVED_CANVAS_MESSAGE);
    // undo / redo restore and loadDoc / reset replace: exempt
    s().undo(); // back to before the second card
    expect(s().nodes).toHaveLength(3);
    s().redo();
    expect(s().nodes).toHaveLength(4);
    s().loadDoc(docOf({ derivedFrom: FROM, nodes: [img()] }));
    expect(s().nodes).toHaveLength(1);
    s().reset();
    expect(s().nodes).toHaveLength(0);
  });

  it("FR-CMP-02: a free canvas is unaffected", async () => {
    st().loadDoc(docOf());
    expect(isDerivedCanvasOpen()).toBe(false);
    expect((await bus.dispatch("canvas.addTextNote", { pos: { x: 0, y: 300 } })).ok).toBe(true);
    expect((await bus.dispatch("canvas.connect", CONNECT)).ok).toBe(true);
    expect(st().nodes).toHaveLength(3);
    expect(st().edges).toHaveLength(1);
  });
});

describe("the builder's door and the copies", () => {
  it("upsertDerivedCanvas creates a canvas, then replaces it in place", async () => {
    const proj = await projectWith("Derived", (projectId) => [docOf({ id: "free1", name: "Free", projectId, nodes: [] })]);
    const storage = getStorage();
    const plan = (over: Partial<CanvasDoc>) => docOf({ projectId: proj, derivedFrom: FROM, ...over });

    const first = await upsertDerivedCanvas(plan({ id: "" }));
    expect(first.created).toBe(true);
    expect((await storage.loadCanvas(first.canvasId))!).toMatchObject({ derivedFrom: FROM, projectId: proj, schemaVersion: SCHEMA_VERSION });
    expect((await storage.listCanvases()).find((m) => m.id === first.canvasId)!.derivedFrom).toEqual({ planId: "plan_1", section: "B" });
    expect((await storage.getIndex()).order).toEqual(["free1", first.canvasId]);
    expect(useApp.getState().canvases.map((c) => c.id)).toEqual(["free1", first.canvasId]); // the tab strip is current
    expect(st().id).toBe("free1"); // the open canvas stays open

    // the same id again: replaced in place
    const second = await upsertDerivedCanvas(plan({ id: first.canvasId, name: "Body v2", nodes: [img()], derivedFrom: { ...FROM, builtAt: 2 } }));
    expect(second).toEqual({ canvasId: first.canvasId, created: false });
    expect((await storage.loadCanvas(first.canvasId))!.nodes.map((n) => n.id)).toEqual(["img"]);
    expect((await storage.getIndex()).order).toEqual(["free1", first.canvasId]);
    expect(useApp.getState().canvases.find((c) => c.id === first.canvasId)!.name).toBe("Body v2");

    // the OPEN canvas takes it live: one content write, no undo step, the store and the stored copy agree
    await switchToCanvas(first.canvasId);
    expect(isDerivedCanvasOpen()).toBe(true);
    const rev = st().rev;
    const third = await upsertDerivedCanvas(plan({ id: first.canvasId, edges: [frameEdge()], derivedFrom: { ...FROM, builtAt: 3 } }));
    expect(third).toEqual({ canvasId: first.canvasId, created: false });
    expect(st().nodes.map((n) => n.id)).toEqual(["img", "gen"]);
    expect(st().edges.map((e) => e.id)).toEqual(["e1"]);
    expect(st().derivedFrom).toEqual({ ...FROM, builtAt: 3 });
    expect(st().rev).toBe(rev + 1);
    expect(st().past).toHaveLength(0);
    const stored = (await storage.loadCanvas(first.canvasId))!;
    expect(stored.nodes.map((n) => n.id)).toEqual(["img", "gen"]);
    expect(stored.derivedFrom).toEqual({ ...FROM, builtAt: 3 });

    // an unknown id makes a new canvas; a free canvas is never overwritten
    const fourth = await upsertDerivedCanvas(plan({ id: "gone" }));
    expect(fourth.created).toBe(true);
    expect(fourth.canvasId).not.toBe("gone");
    await expect(upsertDerivedCanvas(plan({ id: "free1" }))).rejects.toMatchObject({ code: "REJECTED" });
    expect((await storage.loadCanvas("free1"))!.derivedFrom).toBeUndefined();
    useProjects.getState().closeProject();
  });

  it("an imported or duplicated canvas never carries derivedFrom", async () => {
    // the JSON file reads back as a free canvas
    expect(parseCanvasJson(packCanvasJson(docOf({ derivedFrom: FROM }))).canvas.derivedFrom).toBeUndefined();
    const proj = await projectWith("Copies", (projectId) => [docOf({ id: "d1", projectId, derivedFrom: FROM })]);
    const storage = getStorage();
    expect(isDerivedCanvasOpen()).toBe(true);
    // importCanvasDoc, even when handed the raw document
    const imported = await importCanvasDoc(docOf({ id: "d1", projectId: proj, derivedFrom: FROM }));
    expect((await storage.loadCanvas(imported))!.derivedFrom).toBeUndefined();
    expect(st().id).toBe(imported);
    expect(isDerivedCanvasOpen()).toBe(false);
    // a duplicate of the derived canvas
    await switchToCanvas("d1");
    expect(isDerivedCanvasOpen()).toBe(true);
    await duplicateActiveCanvas();
    const copy = st().id!;
    expect(copy).not.toBe("d1");
    expect(isDerivedCanvasOpen()).toBe(false);
    expect((await storage.loadCanvas(copy))!.derivedFrom).toBeUndefined();
    expect((await storage.listCanvases()).find((m) => m.id === copy)!.derivedFrom).toBeUndefined();
    expect((await storage.loadCanvas("d1"))!.derivedFrom).toEqual(FROM); // the original keeps its flag
    useProjects.getState().closeProject();
  });
});
