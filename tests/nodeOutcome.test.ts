/**
 * The one terminal writer (the node status standard, rebuild step C6): settleNodeRun / settleNodeRuns /
 * patchNodeAnywhere in the kernel, written through the app's sink (src/state/nodeOutcomeSink.ts) — the
 * open canvas in one store commit without a snapshot, a closed canvas's stored document inside the
 * canvas lane, and the canvas CAPTURED at run start whatever is open at settle time.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { configureNodeOutcomeSink, patchNodeAnywhere, settleNodeRun, settleNodeRuns } from "../src/kernel/runs/nodeOutcome";
import { eventHub } from "../src/kernel/events/hub";
import { KernelError } from "../src/kernel/protocol/errors";
import { createCanvasStore } from "../src/state/canvasStore";
import { createNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { laneIdle } from "../src/state/canvasLane";
import type { StorageAdapter } from "../src/storage/storage";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const text = (id: string, x = 0): Node => ({ id, type: "text", position: { x, y: 0 }, data: { text: id } });
const docOf = (id: string, nodes: Node[]): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id, name: id, viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 1 });

/** an in-memory storage with a log of every load / save (begin + end) */
function memStorage(docs: CanvasDoc[]) {
  const map = new Map(docs.map((d) => [d.id, structuredClone(d)]));
  const ops: string[] = [];
  const storage = {
    loadCanvas: async (id: string) => {
      ops.push(`load:${id}`);
      await Promise.resolve();
      const d = map.get(id);
      return d ? structuredClone(d) : null;
    },
    saveCanvas: async (d: CanvasDoc) => {
      ops.push(`save:${d.id}`);
      await Promise.resolve();
      map.set(d.id, structuredClone(d));
    },
  } as unknown as StorageAdapter;
  return { storage, map, ops };
}

function setup(openId = "A", nodes: Node[] = [text("n1"), text("n2", 300)], closed: CanvasDoc[] = [docOf("B", [text("b1")])]) {
  const store = createCanvasStore();
  store.getState().loadDoc(docOf(openId, nodes));
  const mem = memStorage([docOf(openId, nodes), ...closed]);
  const logs: string[] = [];
  const sink = createNodeOutcomeSink({ store, storage: () => mem.storage, log: (t) => logs.push(t) });
  configureNodeOutcomeSink(sink);
  return { store, mem, logs, sink };
}

afterEach(() => configureNodeOutcomeSink(null));

describe("settleNodeRun on the open canvas", () => {
  it("one store commit, no snapshot; lastRun names the keys it wrote (+ @box); an undefined patch value deletes the key", async () => {
    const plain: Node = { id: "n1", type: "x.plain", position: { x: 0, y: 0 }, data: {} }; // a type that declares no box: the settle's box is kept
    const { store } = setup("A", [plain, text("n2", 300)]);
    store.getState().updateNodeData("n1", { needsProbe: true, stale: "x" });
    const pastBefore = store.getState().past.length;
    let commits = 0;
    const off = store.subscribe((s, p) => {
      if (s.nodes !== p.nodes) commits++;
    });
    const r = await settleNodeRun({
      canvasId: "A",
      nodeId: "n1",
      outcome: { status: "done", runId: "run_1", kind: "ingest.probe", note: "ok" },
      patch: { posterKey: "poster:1", needsProbe: undefined, stale: undefined },
      box: { width: 320, height: 180 },
    });
    off();
    expect(r).toBe("open");
    expect(commits).toBe(1);
    expect(store.getState().past.length).toBe(pastBefore); // background data: never a snapshot
    const n1 = store.getState().nodes.find((n) => n.id === "n1")!;
    const d = n1.data as Record<string, unknown>;
    expect(d.posterKey).toBe("poster:1");
    expect("needsProbe" in d).toBe(false);
    expect("stale" in d).toBe(false);
    expect(d.lastRun).toMatchObject({ status: "done", runId: "run_1", kind: "ingest.probe", note: "ok", wrote: ["posterKey", "needsProbe", "stale", "@box"] });
    expect(typeof (d.lastRun as { at: number }).at).toBe("number");
    expect([n1.width, n1.height]).toEqual([320, 180]);
  });

  it("a failure keeps the KernelError's message and code; cancelled carries no error", async () => {
    const { store } = setup();
    await settleNodeRuns("A", [
      { nodeId: "n1", outcome: { status: "failed", runId: "r1", error: new KernelError("NOT_AVAILABLE", "The Python worker is missing.") } },
      { nodeId: "n2", outcome: { status: "cancelled", runId: "r2", error: new Error("aborted") } },
    ]);
    const lr = (id: string) => (store.getState().nodes.find((n) => n.id === id)!.data as { lastRun: Record<string, unknown> }).lastRun;
    expect(lr("n1")).toMatchObject({ status: "failed", error: "The Python worker is missing.", code: "NOT_AVAILABLE" });
    expect(lr("n2")).toEqual({ status: "cancelled", at: expect.any(Number), runId: "r2" });
  });

  it("node.statusChanged {recorded:true} is emitted AFTER the write, with the captured canvasId", async () => {
    const { store } = setup();
    const seen: { payload: unknown; ctx: unknown; hadLastRun: boolean }[] = [];
    const off = eventHub.on("node.statusChanged", (e) => {
      const n = store.getState().nodes.find((x) => x.id === (e.payload as { nodeId: string }).nodeId);
      seen.push({ payload: e.payload, ctx: e.ctx, hadLastRun: !!(n?.data as { lastRun?: unknown }).lastRun });
    });
    await settleNodeRun({ canvasId: "A", nodeId: "n2", outcome: { status: "done", runId: "run_9" } });
    off();
    expect(seen).toHaveLength(1);
    expect(seen[0].payload).toEqual({ nodeId: "n2", status: "done", runId: "run_9", recorded: true });
    expect(seen[0].ctx).toMatchObject({ canvasId: "A", nodeId: "n2", runId: "run_9" });
    expect(seen[0].hadLastRun).toBe(true);
  });

  it("a node that is not on the canvas (undone, deleted) → 'missing' + a ledger entry, no event, no throw", async () => {
    const { store, logs } = setup();
    const seen: unknown[] = [];
    const off = eventHub.on("node.statusChanged", (e) => seen.push(e.payload));
    const r = await settleNodeRun({ canvasId: "A", nodeId: "ghost", outcome: { status: "done", runId: "r" }, patch: { blobKey: "b" } });
    off();
    expect(r).toBe("missing");
    expect(seen).toEqual([]);
    expect(logs.join("\n")).toMatch(/not on canvas A/);
    expect(store.getState().nodes.some((n) => n.id === "ghost")).toBe(false);
  });
});

describe("settleNodeRun on a closed canvas", () => {
  it("the stored document is loaded, migrated, patched and saved inside the lane; the open store is untouched", async () => {
    const { store, mem } = setup();
    const before = store.getState().nodes;
    const r = await settleNodeRun({ canvasId: "B", nodeId: "b1", outcome: { status: "done", runId: "rb" }, patch: { words: 3 } });
    expect(r).toBe("closed");
    expect(store.getState().nodes).toBe(before);
    expect(mem.ops).toEqual(["load:B", "save:B"]);
    const stored = mem.map.get("B")!;
    expect(stored.schemaVersion).toBe(SCHEMA_VERSION);
    expect(stored.nodes[0].data).toMatchObject({ text: "b1", words: 3, lastRun: { status: "done", runId: "rb", wrote: ["words"] } });
  });

  it("a deleted canvas → 'missing' for every item, nothing saved, no throw", async () => {
    const { mem, logs } = setup();
    const r = await settleNodeRuns("gone", [{ nodeId: "x", outcome: { status: "failed", error: "boom" } }]);
    expect(r).toEqual(["missing"]);
    expect(mem.ops).toEqual(["load:gone"]);
    expect(logs.join("\n")).toMatch(/canvas gone is gone/);
  });

  it("the canvas opened while the settle waited for the lane → the lane's re-check writes the STORE, not the stored copy", async () => {
    const { store, mem } = setup();
    // the settle starts while A is open (so B is closed) …
    const settling = settleNodeRun({ canvasId: "B", nodeId: "b1", outcome: { status: "done", runId: "rb" } });
    // … and B opens before the lane runs the settle (an open that did not go through the lane — the check is inside it)
    store.getState().loadDoc(docOf("B", [text("b1")]));
    expect(await settling).toBe("open");
    expect((store.getState().nodes[0].data as { lastRun?: { runId: string } }).lastRun?.runId).toBe("rb");
    expect(mem.ops).toEqual([]); // the stored copy was never touched
  });

  it("patchNodeAnywhere: the same routing without an outcome or an event", async () => {
    const { store, mem } = setup();
    const seen: unknown[] = [];
    const off = eventHub.on("node.statusChanged", (e) => seen.push(e.payload));
    expect(await patchNodeAnywhere({ canvasId: "A", nodeId: "n1", patch: { provider: { id: "p", mediaId: "m" } } })).toBe("open");
    expect(await patchNodeAnywhere({ canvasId: "B", nodeId: "b1", patch: { provider: { id: "p", mediaId: "m2" } } })).toBe("closed");
    off();
    expect(seen).toEqual([]);
    expect(store.getState().nodes[0].data).toMatchObject({ provider: { mediaId: "m" } });
    expect("lastRun" in (store.getState().nodes[0].data as object)).toBe(false);
    expect(mem.map.get("B")!.nodes[0].data).toMatchObject({ provider: { mediaId: "m2" } });
    expect("lastRun" in (mem.map.get("B")!.nodes[0].data as object)).toBe(false);
  });

  it("without a sink a settle writes nothing and never throws", async () => {
    configureNodeOutcomeSink(null);
    expect(await settleNodeRun({ canvasId: "A", nodeId: "n1", outcome: { status: "done" } })).toBe("missing");
  });
});

describe("the patch queue forwards a patch captured for a closed canvas to its stored document", () => {
  it("a background patch for B arriving while A is open lands in B's stored document (never on A)", async () => {
    const { store, mem, sink } = setup();
    const { patchQueueOf } = await import("../src/state/patchQueue");
    const q = patchQueueOf(store)!;
    q.setDropHandler((d, open) => sink.forwardDropped(d, open));
    q.configure("sync");
    q.queue({ canvasId: "B", nodeId: "b1", data: { mediaDurationSec: 4.5 } });
    await laneIdle();
    expect(store.getState().nodes.every((n) => (n.data as { mediaDurationSec?: number }).mediaDurationSec === undefined)).toBe(true);
    expect(mem.map.get("B")!.nodes[0].data).toMatchObject({ mediaDurationSec: 4.5 });
  });
});

describe("a run started on canvas A and settled after switching to B lands in A's stored document (the app)", () => {
  beforeEach(async () => {
    const { canvasStore } = await import("../src/state/canvasStore");
    canvasStore.getState().reset();
  });

  it("switch A → B mid-run, settle → A's stored doc has the outcome, B is untouched; returning to A shows it", async () => {
    const { useProjects } = await import("../src/projects/projectsStore");
    const { useApp } = await import("../src/state/appStore");
    const { canvasStore } = await import("../src/state/canvasStore");
    const { getStorage } = await import("../src/storage/storage");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { switchToCanvas } = await import("../src/state/controller");
    armNodeOutcomeSink();
    const p = useProjects.getState();
    const proj = (await p.createProject("Settle", "Ai UGC"))!;
    p.openProject(proj);
    const storage = getStorage();
    await storage.saveCanvas({ ...docOf("sA", [text("t1")]), projectId: proj });
    await storage.saveCanvas({ ...docOf("sB", [text("u1")]), projectId: proj });
    await storage.setIndex({ order: ["sA", "sB"], activeId: "sA" });
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === proj), "sA");
    canvasStore.getState().loadDoc((await storage.loadCanvas("sA"))!);

    const canvasAtStart = canvasStore.getState().id!; // what a run captures when it starts
    await switchToCanvas("sB");
    expect(canvasStore.getState().id).toBe("sB");
    const bBefore = structuredClone(canvasStore.getState().nodes);

    expect(await settleNodeRun({ canvasId: canvasAtStart, nodeId: "t1", outcome: { status: "done", runId: "run_tx", note: "12 words · en" } })).toBe("closed");
    expect(((await storage.loadCanvas("sA"))!.nodes[0].data as { lastRun?: unknown }).lastRun).toMatchObject({ status: "done", runId: "run_tx", note: "12 words · en" });
    expect(canvasStore.getState().nodes).toEqual(bBefore);
    expect(((await storage.loadCanvas("sB"))!.nodes[0].data as { lastRun?: unknown }).lastRun).toBeUndefined();

    await switchToCanvas("sA");
    expect((canvasStore.getState().nodes[0].data as { lastRun?: { status: string } }).lastRun?.status).toBe("done");
    p.closeProject();
  });

  it("a settle that lands on the LEAVING canvas while the open of the next one loads is saved with it (never lost to the swap)", async () => {
    const { useProjects } = await import("../src/projects/projectsStore");
    const { useApp } = await import("../src/state/appStore");
    const { canvasStore } = await import("../src/state/canvasStore");
    const { getStorage, setStorage } = await import("../src/storage/storage");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { switchToCanvas } = await import("../src/state/controller");
    armNodeOutcomeSink();
    const p = useProjects.getState();
    const proj = (await p.createProject("Leave", "Ai UGC"))!;
    p.openProject(proj);
    const real = getStorage();
    await real.saveCanvas({ ...docOf("lA", [text("t1")]), projectId: proj });
    await real.saveCanvas({ ...docOf("lB", [text("u1")]), projectId: proj });
    await real.setIndex({ order: ["lA", "lB"], activeId: "lA" });
    useApp.getState().setCanvases((await real.listCanvases()).filter((m) => m.projectId === proj), "lA");
    canvasStore.getState().loadDoc((await real.loadCanvas("lA"))!);

    // the load of B is held open: the settle for A arrives while A is still the store's canvas
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let loadingB!: () => void;
    const loadStarted = new Promise<void>((r) => (loadingB = r));
    const slow = Object.create(real) as typeof real;
    slow.loadCanvas = async (id: string) => {
      if (id === "lB") {
        loadingB();
        await gate;
      }
      return real.loadCanvas(id);
    };
    setStorage(slow);
    try {
      const switching = switchToCanvas("lB");
      await loadStarted;
      expect(await settleNodeRun({ canvasId: "lA", nodeId: "t1", outcome: { status: "failed", runId: "r_late", error: "worker died" } })).toBe("open");
      release();
      await switching;
      expect(canvasStore.getState().id).toBe("lB");
      expect(((await real.loadCanvas("lA"))!.nodes[0].data as { lastRun?: unknown }).lastRun).toMatchObject({ status: "failed", runId: "r_late", error: "worker died" });
    } finally {
      setStorage(real);
      p.closeProject();
    }
  });
});
