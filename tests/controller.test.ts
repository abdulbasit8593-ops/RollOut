/**
 * deleteActiveCanvas chooses its neighbours INSIDE the active project (Phase 2,
 * decision D1). The workspace index is global across projects, so before this
 * a safe-delete could merge nodes into the canvas of another project and then
 * open that foreign canvas.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProjects } from "../src/projects/projectsStore";
import { useApp } from "../src/state/appStore";
import { canvasStore } from "../src/state/canvasStore";
import { getStorage } from "../src/storage/storage";
import { deleteActiveCanvas } from "../src/state/controller";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const doc = (id: string, projectId: string, nodes: CanvasDoc["nodes"] = []): CanvasDoc => ({
  schemaVersion: SCHEMA_VERSION,
  id,
  name: id,
  projectId,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes,
  edges: [],
  updatedAt: 1,
});

describe("deleteActiveCanvas chooses neighbours inside the active project (D1)", () => {
  beforeEach(() => canvasStore.getState().reset());

  it("safe-delete merges into the left neighbour of the same project, never into another project", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A", "Ai UGC"))!;
    const b = (await p.createProject("B", "Ai UGC"))!;
    const storage = getStorage();
    await storage.saveCanvas(doc("cB1", b));
    await storage.saveCanvas(doc("cA1", a));
    await storage.saveCanvas(doc("cA2", a, [{ id: "n1", type: "text", position: { x: 10, y: 10 }, data: { text: "x" } }]));
    await storage.setIndex({ order: ["cB1", "cA1", "cA2"], activeId: "cA2" }); // global order: the canvas of B sits to the LEFT of A
    p.openProject(a);
    const metas = (await storage.listCanvases()).filter((m) => m.projectId === a);
    useApp.getState().setCanvases(metas, "cA2");
    canvasStore.getState().loadDoc((await storage.loadCanvas("cA2"))!);

    await deleteActiveCanvas("safe");

    expect((await storage.loadCanvas("cB1"))!.nodes).toHaveLength(0); // untouched
    expect((await storage.loadCanvas("cA1"))!.nodes.map((n) => n.id)).toEqual(["n1"]);
    expect(await storage.loadCanvas("cA2")).toBeNull();
    expect(canvasStore.getState().id).toBe("cA1");
  });

  it("purging the last canvas of a project creates a fresh canvas STAMPED with the project, not a foreign one", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A2", "Ai UGC"))!;
    const b = (await p.createProject("B2", "Ai UGC"))!;
    const storage = getStorage();
    await storage.saveCanvas(doc("dB1", b));
    await storage.saveCanvas(doc("dA1", a));
    await storage.setIndex({ order: ["dB1", "dA1"], activeId: "dA1" });
    p.openProject(a);
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), "dA1");
    canvasStore.getState().loadDoc((await storage.loadCanvas("dA1"))!);

    await deleteActiveCanvas("purge");

    const open = canvasStore.getState();
    expect(open.id).not.toBe("dB1");
    expect(open.projectId).toBe(a);
    expect((await storage.loadCanvas(open.id!))?.projectId).toBe(a);
  });
});

describe("canvas.saved / canvas.opened (Phase 3)", () => {
  it("openCanvas announces the canvas; saveNow announces only after the IDB put; nothing-to-save stays silent", async () => {
    const { switchToCanvas, saveNow } = await import("../src/state/controller");
    const { eventHub } = await import("../src/kernel/events/hub");
    const { getStorage } = await import("../src/storage/storage");
    const p = useProjects.getState();
    const a = (await p.createProject("Ev", "Ai UGC"))!;
    p.openProject(a);
    const storage = getStorage();
    await storage.saveCanvas(doc("cE1", a));
    await storage.saveCanvas(doc("cE2", a));
    await storage.setIndex({ order: ["cE1", "cE2"], activeId: "cE1" });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), "cE1");
    canvasStore.getState().loadDoc((await storage.loadCanvas("cE1"))!);
    const got: string[] = [];
    const off = eventHub.on("canvas.*", (e) => got.push(`${e.name}:${(e.payload as { canvasId: string }).canvasId}`));
    canvasStore.getState().addTextNode({ x: 0, y: 0 }); // rev moves → a save is due
    await switchToCanvas("cE2"); // saveNow(cE1) then openCanvas(cE2)
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.filter((g) => !g.startsWith("canvas.changed"))).toEqual(["canvas.saved:cE1", "canvas.opened:cE2"]);
    expect((await storage.loadCanvas("cE1"))!.nodes).toHaveLength(1); // the put happened before the event
    const before = got.length;
    await saveNow(); // nothing to save → no event
    await Promise.resolve();
    expect(got).toHaveLength(before);
    off();
    p.closeProject();
  });
});

describe("autosave reads content-only rev (C3)", () => {
  it("after an open: selections, measurements, drag frames, edge remaps and an equal view never save; a view move saves 8 s after, never mid-gesture", async () => {
    const { switchToCanvas } = await import("../src/state/controller");
    const p = useProjects.getState();
    const a = (await p.createProject("Rev", "Ai UGC"))!;
    p.openProject(a);
    const storage = getStorage();
    await storage.saveCanvas(doc("cR0", a));
    await storage.saveCanvas(doc("cR1", a, [{ id: "n1", type: "text", position: { x: 0, y: 0 }, data: { text: "x" } }]));
    await storage.setIndex({ order: ["cR0", "cR1"], activeId: "cR0" });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), "cR0");
    canvasStore.getState().loadDoc((await storage.loadCanvas("cR0"))!);
    await switchToCanvas("cR1");
    const save = vi.spyOn(storage, "saveCanvas").mockResolvedValue(undefined as never);
    vi.useFakeTimers();
    try {
      const st = () => canvasStore.getState();
      st().onNodesChange([{ type: "select", id: "n1", selected: true }]);
      st().onNodesChange([{ type: "dimensions", id: "n1", dimensions: { width: 220, height: 80 } }]);
      st().onNodesChange([{ type: "position", id: "n1", position: { x: 5, y: 5 }, dragging: true }]);
      canvasStore.setState((s) => ({ edges: s.edges.map((e) => ({ ...e })) })); // an edge remap (content-equal)
      st().setViewport({ ...st().viewport }); // React Flow's onMoveEnd after an open: the same view, a new object
      await vi.advanceTimersByTimeAsync(20_000);
      expect(save).not.toHaveBeenCalled();

      useApp.getState().setInteracting(true); // a pan is running
      st().setViewport({ x: 40, y: 0, zoom: 1 });
      await vi.advanceTimersByTimeAsync(20_000);
      expect(save).not.toHaveBeenCalled(); // due mid-gesture: waits
      useApp.getState().setInteracting(false);
      await vi.advanceTimersByTimeAsync(8_500);
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0][0].viewport).toEqual({ x: 40, y: 0, zoom: 1 });
    } finally {
      vi.useRealTimers();
      save.mockRestore();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });
});
