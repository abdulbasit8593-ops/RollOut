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

describe("the save scheduler in the app (C5)", () => {
  async function openFresh(tag: string, nodes: CanvasDoc["nodes"] = []) {
    const { switchToCanvas } = await import("../src/state/controller");
    const p = useProjects.getState();
    const a = (await p.createProject(tag, "Ai UGC"))!;
    p.openProject(a);
    const storage = getStorage();
    await storage.saveCanvas(doc(`${tag}0`, a));
    await storage.saveCanvas(doc(`${tag}1`, a, nodes));
    await storage.setIndex({ order: [`${tag}0`, `${tag}1`], activeId: `${tag}0` });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), `${tag}0`);
    canvasStore.getState().loadDoc((await storage.loadCanvas(`${tag}0`))!);
    await switchToCanvas(`${tag}1`);
    return { p, storage };
  }

  it("nothing is scheduled after an open or a session-only change; a content change is due QUIET_MS later", async () => {
    const { savePending } = await import("../src/state/controller");
    const { p, storage } = await openFresh("cS", [{ id: "n1", type: "text", position: { x: 0, y: 0 }, data: { text: "x" } }]);
    const save = vi.spyOn(storage, "saveCanvas");
    vi.useFakeTimers();
    try {
      expect(savePending()).toMatchObject({ dueAt: null, firstDirtyAt: null, waitingForBusy: false });
      const st = () => canvasStore.getState();
      st().onNodesChange([{ type: "select", id: "n1", selected: true }]);
      st().onNodesChange([{ type: "dimensions", id: "n1", dimensions: { width: 220, height: 80 } }]);
      expect(savePending().dueAt).toBeNull();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(save).not.toHaveBeenCalled();

      const t0 = Date.now();
      st().addTextNode({ x: 300, y: 0 });
      expect(savePending().dueAt).toBe(t0 + 1500);
      await vi.advanceTimersByTimeAsync(1400);
      expect(save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(save).toHaveBeenCalledTimes(1);
      expect(savePending().dueAt).toBeNull();
    } finally {
      vi.useRealTimers();
      save.mockRestore();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });

  it("a content change made before a 12 s gesture is saved after the gesture ends, never during it", async () => {
    const { p, storage } = await openFresh("cG");
    const save = vi.spyOn(storage, "saveCanvas");
    vi.useFakeTimers();
    try {
      canvasStore.getState().addTextNode({ x: 0, y: 0 });
      useApp.getState().setInteracting(true); // a continuous pan
      for (let i = 0; i < 12; i++) {
        await vi.advanceTimersByTimeAsync(1000);
        canvasStore.getState().setViewport({ x: i * 10, y: 0, zoom: 1 }); // the view moves (the engine writes it at the end; a drag stream here)
      }
      expect(save).not.toHaveBeenCalled(); // past QUIET_MS and MAX_WAIT_MS: still nothing mid-gesture
      useApp.getState().setInteracting(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(save).not.toHaveBeenCalled(); // BUSY_RETRY_MS after the end
      await vi.advanceTimersByTimeAsync(100);
      expect(save).toHaveBeenCalledTimes(1);
      expect(save.mock.calls[0][0].nodes).toHaveLength(1);
      expect(save.mock.calls[0][0].viewport).toEqual({ x: 110, y: 0, zoom: 1 }); // the view rode along
      await vi.advanceTimersByTimeAsync(20_000);
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      save.mockRestore();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });

  it("canvas.saved names the changed and removed nodes; the tab strip is re-rendered only on a rename", async () => {
    const { saveNow } = await import("../src/state/controller");
    const { eventHub } = await import("../src/kernel/events/hub");
    const { p } = await openFresh("cD", [
      { id: "n1", type: "text", position: { x: 0, y: 0 }, data: { text: "x" } },
      { id: "n2", type: "text", position: { x: 300, y: 0 }, data: { text: "y" } },
      { id: "n3", type: "text", position: { x: 600, y: 0 }, data: { text: "z" } },
    ]);
    const saved: Record<string, unknown>[] = [];
    const off = eventHub.on("canvas.saved", (e) => saved.push(e.payload as Record<string, unknown>));
    let tabRenders = 0;
    const offTabs = useApp.subscribe((s, prev) => {
      if (s.canvases !== prev.canvases) tabRenders++;
    });
    try {
      const st = () => canvasStore.getState();
      st().onNodesChange([{ type: "select", id: "n3", selected: true }]); // session state: not in dirtyNodes
      st().updateNodeData("n1", { text: "changed" });
      st().mutate((d) => ({ nodes: d.nodes.filter((n) => n.id !== "n2"), edges: d.edges }));
      const added = st().addTextNode({ x: 900, y: 0 });
      await saveNow();
      expect(saved).toHaveLength(1);
      expect([...(saved[0].dirtyNodes as string[])].sort()).toEqual(["n1", added].sort());
      expect(saved[0].removedNodes).toEqual(["n2"]);
      expect(tabRenders).toBe(0);

      st().updateNodeData("n3", { text: "again" });
      await saveNow();
      expect(saved[1].dirtyNodes).toEqual(["n3"]); // only what changed since the previous save
      expect(saved[1].removedNodes).toEqual([]);
      expect(tabRenders).toBe(0);

      st().rename("Renamed");
      await saveNow();
      expect(tabRenders).toBe(1);
      expect(useApp.getState().canvases.find((c) => c.id === "cD1")?.name).toBe("Renamed");
    } finally {
      off();
      offTabs();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });
});

describe("the one-write open path (C7, the data plane R5)", () => {
  async function twoCanvases(tag: string, nodes: CanvasDoc["nodes"] = []) {
    const p = useProjects.getState();
    const a = (await p.createProject(tag, "Ai UGC"))!;
    p.openProject(a);
    const storage = getStorage();
    await storage.saveCanvas(doc(`${tag}0`, a));
    await storage.saveCanvas(doc(`${tag}1`, a, nodes));
    await storage.setIndex({ order: [`${tag}0`, `${tag}1`], activeId: `${tag}0` });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), `${tag}0`);
    canvasStore.getState().loadDoc((await storage.loadCanvas(`${tag}0`))!);
    return { p, a, storage };
  }

  it("a switch is ONE canvasStore write at rev 0, one parallel read of the document / index / metas, the index remembered, the tabs from metas; nothing is saved in the 20 s after", async () => {
    const { switchToCanvas } = await import("../src/state/controller");
    const text = (id: string, x: number) => ({ id, type: "text", position: { x, y: 0 }, data: { text: id } });
    const { p, storage } = await twoCanvases("cO", [text("n1", 0), text("n2", 300), text("n3", 600)]);
    const reads = { load: vi.spyOn(storage, "loadCanvas"), index: vi.spyOn(storage, "getIndex"), metas: vi.spyOn(storage, "listCanvases"), setIndex: vi.spyOn(storage, "setIndex") };
    let nodeWrites = 0;
    let writes = 0;
    const off = canvasStore.subscribe((s, prev) => {
      writes++;
      if (s.nodes !== prev.nodes) nodeWrites++;
    });
    try {
      await switchToCanvas("cO1");
      expect(nodeWrites).toBe(1);
      expect(writes).toBe(1); // THE write of an open: nothing before or after it touches the store
      expect(canvasStore.getState().id).toBe("cO1");
      expect(canvasStore.getState().rev).toBe(0);
      expect(reads.load).toHaveBeenCalledTimes(1);
      expect(reads.index).toHaveBeenCalledTimes(1);
      expect(reads.metas).toHaveBeenCalledTimes(1);
      expect(reads.setIndex).toHaveBeenCalledWith({ order: ["cO0", "cO1"], activeId: "cO1" });
      expect(useApp.getState().activeId).toBe("cO1");
      expect(useApp.getState().canvases.map((c) => c.id)).toEqual(["cO0", "cO1"]);
      await vi.waitFor(async () => expect((await storage.getIndex()).activeId).toBe("cO1")); // fire-and-forget, but it lands
      const save = vi.spyOn(storage, "saveCanvas");
      vi.useFakeTimers();
      try {
        await vi.advanceTimersByTimeAsync(20_000);
        expect(save).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        save.mockRestore();
      }
    } finally {
      off();
      for (const s of Object.values(reads)) s.mockRestore();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });

  it("the poster sweep on canvas.opened reads keys only: zero getPoster for healthy posters, one key listing per session, no re-check on a switch back", async () => {
    await import("../src/canvas/nodeManifests"); // the asset manifest: mediaTypeOf answers "video" for kind video
    const { switchToCanvas } = await import("../src/state/controller");
    const { armPosterRepair } = await import("../src/media/repairPoster");
    const video = (id: string, x: number) => ({ id, type: "asset", position: { x, y: 0 }, data: { kind: "video", status: "ready", blobKey: `blob:${id}`, posterKey: `poster:${id}`, width: 1280, height: 720 } });
    const { p, storage } = await twoCanvases("cP", [video("v1", 0), video("v2", 400)]);
    for (const id of ["v1", "v2"]) await storage.setPoster(`poster:${id}`, new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }));
    const getPoster = vi.spyOn(storage, "getPoster");
    const listKeys = vi.spyOn(storage, "listPosterKeys");
    const hasKeys = vi.spyOn(storage, "hasKeys");
    const disarm = armPosterRepair();
    try {
      await switchToCanvas("cP1");
      await vi.waitFor(() => expect(listKeys).toHaveBeenCalledTimes(1), { timeout: 2000 });
      await new Promise((r) => setTimeout(r, 100));
      expect(hasKeys).not.toHaveBeenCalled(); // every key was in the listing
      await switchToCanvas("cP0");
      await switchToCanvas("cP1");
      await new Promise((r) => setTimeout(r, 150)); // the idle slices of both opens
      expect(listKeys).toHaveBeenCalledTimes(1);
      expect(hasKeys).not.toHaveBeenCalled();
      expect(getPoster).not.toHaveBeenCalled();
    } finally {
      disarm();
      getPoster.mockRestore();
      listKeys.mockRestore();
      hasKeys.mockRestore();
      canvasStore.getState().reset();
      p.closeProject();
    }
  });
});

describe("the Studio on canvas.opened (C7): sequences follow the project, the stale sweep runs once per canvas", () => {
  async function feedWith(openId: () => string | null) {
    const { createSequenceFeed } = await import("../src/plugins/studio/openFeed");
    const idles: (() => void)[] = [];
    const deps = {
      loadSequences: vi.fn(async () => {}),
      cleanup: vi.fn(async () => 0),
      openCanvasId: openId,
      idle: (cb: () => void) => void idles.push(cb),
      info: vi.fn(),
      warn: vi.fn(),
    };
    const runIdles = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      while (idles.length) idles.shift()!();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    return { feed: createSequenceFeed(deps), deps, runIdles };
  }

  it("a switch inside a project reads no sequences; another project does; each canvas is swept once, when idle", async () => {
    let open = "c1";
    const { feed, deps, runIdles } = await feedWith(() => open);
    feed.canvasOpened("c1", "p1");
    await runIdles();
    expect(deps.loadSequences).toHaveBeenCalledTimes(1);
    expect(deps.cleanup).toHaveBeenCalledTimes(1);
    open = "c2";
    feed.canvasOpened("c2", "p1");
    await runIdles();
    expect(deps.loadSequences).toHaveBeenCalledTimes(1); // same project: nothing re-read
    expect(deps.cleanup).toHaveBeenCalledTimes(2);
    open = "c1";
    feed.canvasOpened("c1", "p1");
    await runIdles();
    expect(deps.loadSequences).toHaveBeenCalledTimes(1);
    expect(deps.cleanup).toHaveBeenCalledTimes(2); // c1 was swept this session
    open = "c9";
    feed.canvasOpened("c9", "p2");
    await runIdles();
    expect(deps.loadSequences).toHaveBeenCalledTimes(2); // a project switch
    expect(deps.cleanup).toHaveBeenCalledTimes(3);
  });

  it("a canvas left before its idle slice is swept on its next open; a failed load is read again on the next open", async () => {
    let open: string | null = "c1";
    const { feed, deps, runIdles } = await feedWith(() => open);
    deps.loadSequences.mockRejectedValueOnce(new Error("idb"));
    feed.canvasOpened("c1", "p1");
    open = "c2"; // switched before the idle slice
    await runIdles();
    expect(deps.cleanup).not.toHaveBeenCalled();
    expect(deps.warn).toHaveBeenCalledTimes(1);
    open = "c1";
    feed.canvasOpened("c1", "p1");
    await runIdles();
    expect(deps.loadSequences).toHaveBeenCalledTimes(2); // the failed read is retried
    expect(deps.cleanup).toHaveBeenCalledTimes(1);
  });

  it("the plugin routes canvas.opened through the feed: no pool refresh and no unconditional loadSequences there", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/plugins/studio/index.ts", "utf8");
    const at = src.indexOf('ctx.events.on("canvas.opened"');
    expect(at).toBeGreaterThan(-1);
    const handler = src.slice(at, src.indexOf("});", at));
    expect(handler).toMatch(/feed\.canvasOpened\(/);
    expect(handler).not.toMatch(/refreshPool|loadSequences\(|cleanupStaleCardSequences\(/);
  });
});

describe("the ingest settles through the one writer (the node status standard S5)", () => {
  const JPEG = () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
  const asset = (id: string, data: Record<string, unknown>) => ({ id, type: "asset", position: { x: 0, y: 0 }, data: { name: `${id}.mp4`, kind: "video", origin: "uploaded", ...data } });

  async function withIngest(tag: string, nodes: CanvasDoc["nodes"] = []) {
    await import("../src/canvas/nodeManifests");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { configureNodeOutcomeSink } = await import("../src/kernel/runs/nodeOutcome");
    const { configureProbe, probeDeps } = await import("../src/state/controller");
    const { runRegistry } = await import("../src/kernel/runs/runRegistry");
    const { probeCache } = await import("../src/kernel/media/probeCache");
    armNodeOutcomeSink();
    runRegistry.reset();
    probeCache.reset();
    const p = useProjects.getState();
    const a = (await p.createProject(tag, "Ai UGC"))!;
    p.openProject(a);
    const storage = getStorage();
    await storage.saveCanvas(doc(`${tag}0`, a));
    await storage.saveCanvas(doc(`${tag}1`, a, nodes));
    await storage.setIndex({ order: [`${tag}0`, `${tag}1`], activeId: `${tag}0` });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), `${tag}0`);
    canvasStore.getState().loadDoc((await storage.loadCanvas(`${tag}0`))!);
    const before = { ...probeDeps };
    const done = () => {
      configureProbe(before);
      runRegistry.reset();
      canvasStore.getState().reset();
      p.closeProject();
      configureNodeOutcomeSink(null); // disarmed like the other probe tests (initApp arms it in the app)
    };
    return { storage, runRegistry, probeCache, configureProbe, done };
  }

  it("a dropped file's card is born with its kind and needsProbe (no status word); the probe run names the card, the canvas, lane ingest, verb Reading; its settle deletes needsProbe, writes the facts, the box and lastRun done", async () => {
    const { ingestFiles } = await import("../src/state/controller");
    const { isMediaReady } = await import("../src/kernel/media/pool");
    const { storage, runRegistry, configureProbe, done } = await withIngest("sI");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    configureProbe({
      probe: vi.fn(async () => {
        await gate;
        return { durationSec: 4, width: 1080, height: 1920, poster: JPEG(), thumb: JPEG(), avgColor: "rgb(4, 5, 6)" };
      }),
      stat: vi.fn(async () => null),
    });
    const setPoster = vi.spyOn(storage, "setPoster");
    try {
      ingestFiles([{ path: "C:/in/tall.mp4", name: "tall.mp4", ephemeral: false, size: 7, lastModified: 1 }], { x: 0, y: 0 });
      const [card] = canvasStore.getState().nodes;
      expect(card.data).toMatchObject({ kind: "video", needsProbe: true });
      expect(card.data).not.toHaveProperty("status");
      expect([card.width, card.height]).toEqual([170, 236]); // the pending box
      expect(isMediaReady(card as never)).toBe(false);
      const run = runRegistry.activeForNode(card.id)!;
      expect(run).toMatchObject({ kind: "ingest.probe", nodeIds: [card.id], canvasId: "sI0", lane: "ingest", verb: "Reading" });
      release();
      await vi.waitFor(() => expect(runRegistry.activeForNode(card.id)).toBeUndefined(), { timeout: 5000 });
      const n = canvasStore.getState().nodes[0];
      expect(n.data).not.toHaveProperty("needsProbe");
      expect(n.data).toMatchObject({ durationSec: 4, width: 1080, height: 1920, avgColor: "rgb(4, 5, 6)", lastRun: { status: "done", kind: "ingest.probe", runId: run.runId } });
      expect([n.width, n.height]).toEqual([172, 330]); // the portrait box, derived by the size rule
      expect(isMediaReady(n as never)).toBe(true);
      const posterKey = (n.data as { posterKey: string }).posterKey;
      expect(setPoster.mock.calls.map((c) => c[0])).toEqual([posterKey, `thumb:${posterKey}`]); // THE picture writer: poster + the probe's thumbnail
      expect(canvasStore.getState().past).toHaveLength(1); // the drop's snapshot only: the settle is background data
    } finally {
      setPoster.mockRestore();
      done();
    }
  });

  it("a failed probe settles unreadable + lastRun failed (needsProbe gone, no status word)", async () => {
    const { ingestFiles } = await import("../src/state/controller");
    const { isMediaReady } = await import("../src/kernel/media/pool");
    const { runRegistry, configureProbe, done } = await withIngest("sF");
    configureProbe({ probe: vi.fn(async () => Promise.reject(new Error("video failed to load"))), stat: vi.fn(async () => null) });
    try {
      ingestFiles([{ path: "C:/in/bad.mp4", name: "bad.mp4", ephemeral: false }], { x: 0, y: 0 });
      const id = canvasStore.getState().nodes[0].id;
      await vi.waitFor(() => expect(runRegistry.activeForNode(id)).toBeUndefined(), { timeout: 5000 });
      const d = canvasStore.getState().nodes[0].data as Record<string, unknown>;
      expect(d).toMatchObject({ unreadable: true, lastRun: { status: "failed", kind: "ingest.probe", error: "video failed to load" } });
      expect(d).not.toHaveProperty("needsProbe");
      expect(d).not.toHaveProperty("status");
      expect(d).not.toHaveProperty("error");
      expect(isMediaReady(canvasStore.getState().nodes[0] as never)).toBe(false);
      expect(runRegistry.getRuns().recent.find((r) => r.nodeIds?.includes(id))?.status).toBe("failed");
    } finally {
      done();
    }
  });

  it("an open re-reads a card saved unread: a disk file is probed exactly ONCE through the cache (no decoder), a session file settles failed + unreadable; a second open probes nothing", async () => {
    const { switchToCanvas, SESSION_FILE_GONE } = await import("../src/state/controller");
    const { isMediaReady } = await import("../src/kernel/media/pool");
    const { contentPosterKey, probeCacheKey } = await import("../src/kernel/media/probeCache");
    const nodes = [asset("disk", { path: "C:/in/saved.mp4", needsProbe: true }), asset("sess", { path: "blob:old-session", ephemeral: true, needsProbe: true }), asset("ok", { path: "C:/in/ok.mp4", posterKey: "poster:ok", width: 10, height: 10 })];
    const { storage, runRegistry, probeCache, configureProbe, done } = await withIngest("sR", nodes);
    const posterKey = contentPosterKey(probeCacheKey("C:/in/saved.mp4", 99, 5));
    await storage.setPoster(posterKey, JPEG());
    await probeCache.remember("C:/in/saved.mp4", 99, 5, { meta: { kind: "video", durationSec: 2, width: 1920, height: 1080, avgColor: "rgb(1, 1, 1)", posterKey }, posterKey });
    const probe = vi.fn();
    const stat = vi.fn(async () => ({ size: 99, lastModified: 5 }));
    configureProbe({ probe, stat });
    const created = vi.spyOn(runRegistry, "createRun");
    try {
      await switchToCanvas("sR1");
      const byId = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!;
      await vi.waitFor(() => expect(isMediaReady(byId("disk") as never)).toBe(true), { timeout: 5000 });
      expect(probe).not.toHaveBeenCalled(); // the cache answered: no decoder
      expect(stat).toHaveBeenCalledTimes(1);
      expect(created.mock.calls.map((c) => c[0].nodeIds)).toEqual([["disk"]]); // exactly one probe run, for the disk card only
      expect(byId("disk").data).toMatchObject({ posterKey, width: 1920, height: 1080, lastRun: { status: "done" } });
      expect([byId("disk").width, byId("disk").height]).toEqual([272, 189]);
      await vi.waitFor(() => expect(byId("sess").data).toMatchObject({ unreadable: true, lastRun: { status: "failed", error: SESSION_FILE_GONE, code: "NOT_FOUND" } }));
      expect(byId("sess").data).not.toHaveProperty("needsProbe");
      expect(byId("ok").data).not.toHaveProperty("lastRun"); // a read card is left alone
      await switchToCanvas("sR0");
      await switchToCanvas("sR1");
      await new Promise((r) => setTimeout(r, 50));
      expect(created).toHaveBeenCalledTimes(1); // nothing is unread any more
    } finally {
      created.mockRestore();
      done();
    }
  });

  it("a canvas switch mid-ingest lands the probe's facts in the closed document (the canvas captured at the drop)", async () => {
    const { ingestFiles, switchToCanvas } = await import("../src/state/controller");
    const { storage, runRegistry, configureProbe, done } = await withIngest("sM");
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    configureProbe({
      probe: vi.fn(async () => {
        await gate;
        return { durationSec: 1, width: 1920, height: 1080, poster: JPEG(), avgColor: "rgb(9, 9, 9)" };
      }),
      stat: vi.fn(async () => null),
    });
    try {
      ingestFiles([{ path: "C:/in/mid.mp4", name: "mid.mp4", ephemeral: false, size: 3, lastModified: 3 }], { x: 0, y: 0 });
      const id = canvasStore.getState().nodes[0].id;
      await switchToCanvas("sM1");
      expect(canvasStore.getState().id).toBe("sM1");
      release();
      await vi.waitFor(() => expect(runRegistry.activeForNode(id)).toBeUndefined(), { timeout: 5000 });
      await vi.waitFor(async () => {
        const stored = (await storage.loadCanvas("sM0"))!.nodes.find((n) => n.id === id)!;
        expect(stored.data).toMatchObject({ width: 1920, height: 1080, lastRun: { status: "done", kind: "ingest.probe" } });
        expect(stored.data).not.toHaveProperty("needsProbe");
        expect([stored.width, stored.height]).toEqual([272, 189]); // the box rides the settle
      });
      expect(canvasStore.getState().nodes).toHaveLength(0); // never applied to the open canvas
    } finally {
      done();
    }
  });
});

describe("the ingest settle batch: one writer call per canvas per frame", () => {
  it("fifty settles in one frame are ONE settleNodeRuns per canvas; each add resolves with its own result; the next frame batches anew", async () => {
    const { createSettleBatch } = await import("../src/state/settleBatch");
    const frames: (() => void)[] = [];
    const settle = vi.fn(async (_c: string, items: { nodeId: string }[]) => items.map((i) => (i.nodeId === "gone" ? ("missing" as const) : ("open" as const))));
    const batch = createSettleBatch({ settle, request: (fn) => void frames.push(fn) });
    const outcome = { status: "done" as const };
    const adds = Array.from({ length: 50 }, (_, i) => batch.add("cA", { nodeId: `n${i}`, outcome }));
    const other = batch.add("cB", { nodeId: "gone", outcome });
    expect(frames).toHaveLength(1); // one frame requested for all of them
    expect(batch.pending()).toBe(51);
    expect(settle).not.toHaveBeenCalled();
    frames.splice(0).forEach((f) => f());
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle.mock.calls[0][0]).toBe("cA");
    expect(settle.mock.calls[0][1]).toHaveLength(50);
    expect(await Promise.all(adds)).toEqual(Array(50).fill("open"));
    expect(await other).toBe("missing");
    void batch.add("cA", { nodeId: "late", outcome });
    expect(frames).toHaveLength(1);
    batch.flush(); // a forced flush (a save, an open) hands it over at once
    expect(settle).toHaveBeenCalledTimes(3);
    expect(batch.pending()).toBe(0);
  });
});
