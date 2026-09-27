/**
 * The node status lifecycle (the node status standard, rebuild step S7 — the diagnosis's gate 1, kept
 * forever): a card's LIVE state is its run in the registry and nothing else; its OUTCOME is `lastRun`,
 * written only by the one terminal writer. Driven end to end on the Transcribe card with a fake Python
 * worker (the REAL worker client over a fake transport; only the wiring seam and the desktop flag are
 * mocked): queued → started → progress → result, with an undo mid-run and at the word card, a reload
 * (serialize → migrateDoc → loadDoc into a fresh store with a fresh registry) and a canvas switch.
 *
 * At every checkpoint, for EVERY node on the canvas:
 *   - the status view's `live` equals `activeForNode(id) !== undefined` (nothing but a run is live);
 *   - node.data carries none of RETIRED_NODE_KEYS (no status word, no progress, no stamped outcome).
 * And: a transcription behind a busy worker reads "Queued · 1 ahead" and Running only after its own
 * `started` line; a second run on a live card is refused BUSY (the command and the card's Run alike);
 * the worker's heartbeat verdict shows as the view's unresponsive flag; progress writes no store.
 */
import "fake-indexeddb/auto";
import type { Node } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SupervisorEvent } from "../src/kernel/protocol/worker";
import { createWorkerClient, type WorkerClient, type WorkerTransport } from "../src/kernel/workers/client";

const fake = vi.hoisted(() => ({ client: null as WorkerClient | null }));
vi.mock("../src/worker/wiring", () => ({ getWorkerClient: () => fake.client, startWorkerBridge: async () => {} }));
vi.mock("../src/platform/platform", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/platform/platform")>()), isTauri: true }));

import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub, eventHub } from "../src/kernel/events/hub";
import { createRunRegistry, type RunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { configureExecutorRunner } from "../src/kernel/registry/executors";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { RETIRED_NODE_KEYS } from "../src/kernel/protocol/status";
import { isMediaReady } from "../src/kernel/media/pool";
import { canvasStore, createCanvasStore } from "../src/state/canvasStore";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { laneIdle } from "../src/state/canvasLane";
import { getStorage } from "../src/storage/storage";
import { migrateDoc } from "../src/storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { manifest, activate } from "../src/plugins/python-models";
import { readLegacyStatus, resolveNodeStatus } from "../src/canvas/status/useNodeStatus";
import { statusUiFor } from "../src/canvas/status/statusUi";
import { nodeStatusPresentation } from "../src/canvas/status/presentation";
import type { NodeRunView } from "../src/kernel/runs/nodeView";
import "../src/canvas/nodeManifests";

const CANVAS = "c-life";
const doc = (id = CANVAS, nodes: Node[] = [], edges: unknown[] = []): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id, name: id, nodes, edges: edges as CanvasDoc["edges"], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
const words = { language: "en", languageProb: 0.99, model: "large-v3", device: "cpu", words: [{ text: "hi", start: 0, end: 0.4 }], segments: [] };

function makeTransport() {
  let handler: ((evt: SupervisorEvent) => void) | null = null;
  const submitted: Array<{ taskId: string; kind: string; payload: unknown }> = [];
  const cancelled: string[] = [];
  const transport: WorkerTransport = {
    onEvent(cb) {
      handler = cb;
      return () => {
        handler = null;
      };
    },
    submit: async (task) => {
      submitted.push(task);
    },
    cancel: async (taskId) => {
      cancelled.push(taskId);
      return true;
    },
  };
  return { transport, emit: (evt: SupervisorEvent) => handler?.(evt), submitted, cancelled };
}

let host: ReturnType<typeof createPluginHost> | null = null;

/** one video on disk wired straight into two transcribers, on the open canvas */
function seed(): void {
  const tr = (id: string, y: number): Node => ({ id, type: "py.transcribe", position: { x: 600, y }, data: { model: "auto", language: "auto", separateVocals: "auto" } });
  const edge = (id: string, target: string) => ({ id, type: "flow", source: "v", sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } });
  canvasStore.getState().loadDoc(doc(CANVAS, [{ id: "v", type: "asset", position: { x: 0, y: 0 }, data: { kind: "video", name: "clip", path: "C:/clip.mp4", width: 1080, height: 1920, durationSec: 6 } }, tr("t0", 0), tr("t1", 300)], [edge("e0", "t0"), edge("e1", "t1")]));
}

async function setup() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const runs = createRunRegistry({ hub: createEventHub() });
  const h = createPluginHost({
    bus,
    hub: eventHub,
    runs,
    media: createMediaService(),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
    openCanvasId: () => canvasStore.getState().id,
  });
  host = h;
  h.register(manifest, activate, { trust: "core", origin: "bundled" });
  await h.activateAll();
  configureExecutorRunner((node, opts) => h.executeNode(node, opts)); // what hostWiring installs in the app
  armNodeOutcomeSink(); // the one terminal writer's app side (initApp arms it)
  const t = makeTransport();
  fake.client = createWorkerClient({ transport: t.transport });
  t.emit({ type: "hello", workerId: "python-worker", kinds: ["pyInfo", "probeAudio", "transcribe"], pid: 7, version: "0.1.0" });
  return { bus, runs, t };
}

/** the view every surface reads (the node shell's own resolution: the run, else lastRun, else the legacy adapter) */
function viewOf(n: Node, reg: RunRegistry): NodeRunView {
  const data = n.data as Record<string, unknown>;
  const ui = statusUiFor(n.type);
  const legacy = readLegacyStatus(data);
  return resolveNodeStatus(n.id, reg.activeForNode(n.id), data.lastRun, { hasMedia: isMediaReady(n), ...(ui.orphan ? { orphan: ui.orphan } : {}), ...(legacy ? { legacy } : {}) });
}

/** THE invariant, for every node of a canvas */
function expectConsistent(nodes: readonly Node[], reg: RunRegistry, at: string): void {
  expect(nodes.length, `${at}: a canvas with cards`).toBeGreaterThan(0);
  for (const n of nodes) {
    const active = reg.activeForNode(n.id);
    expect(viewOf(n, reg).live, `${at}: ${n.id} live === (activeForNode !== undefined)`).toBe(active !== undefined);
    for (const k of RETIRED_NODE_KEYS) expect(n.data, `${at}: ${n.id} carries no retired key "${k}"`).not.toHaveProperty(k);
  }
}

const node = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!;
const view = (id: string, reg: RunRegistry) => viewOf(node(id), reg);
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => seed());
afterEach(async () => {
  await host?.deactivate("python-models");
  host = null;
  configureExecutorRunner(null);
  configureNodeOutcomeSink(null);
  fake.client?.stop();
  fake.client = null;
});

describe("the node status lifecycle on the Transcribe card", () => {
  it("queued → started → progress → result, a second task queued behind the busy worker, BUSY, the unresponsive flag, undo mid-run and at the word card", async () => {
    const { bus, runs, t } = await setup();
    const listeners0 = eventHub.listenerCount("worker.statusChanged");
    expectConsistent(canvasStore.getState().nodes, runs, "before any run");

    // the first transcription: queued until the worker's started line, then running
    const first = bus.dispatch("py.transcribe", { nodeId: "t0" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    expect(view("t0", runs)).toMatchObject({ status: "queued", live: true, verb: "Transcribing" });
    expectConsistent(canvasStore.getState().nodes, runs, "t0 queued");
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    expect(view("t0", runs)).toMatchObject({ status: "running", live: true });
    expect(nodeStatusPresentation(view("t0", runs), "always").label).toBe("Transcribing");

    // the card's Run: the second transcription waits behind the busy worker
    const second = bus.dispatch("gen.run", { genId: "t1" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(2));
    const q = view("t1", runs);
    expect(q).toMatchObject({ status: "queued", live: true, ahead: 1 });
    expect(nodeStatusPresentation(q, "always").label).toBe("Queued · 1 ahead");
    expectConsistent(canvasStore.getState().nodes, runs, "t1 queued behind t0");

    // a second run on a live card is refused — the agent's command and the card's Run alike (one path)
    const busy = await bus.dispatch("py.transcribe", { nodeId: "t1" });
    expect(!busy.ok && busy.error.code).toBe("BUSY");
    const busyRun = await bus.dispatch("gen.run", { genId: "t0" });
    expect(!busyRun.ok && busyRun.error.code).toBe("BUSY");
    expect(t.submitted).toHaveLength(2); // nothing reached the worker

    // an undo snapshot mid-run: the user moves the video
    const cs = canvasStore.getState();
    cs.snapshot();
    cs.mutate((d) => ({ nodes: d.nodes.map((n) => (n.id === "v" ? { ...n, position: { x: 40, y: 20 } } : n)), edges: d.edges }), { snapshot: false });
    expectConsistent(canvasStore.getState().nodes, runs, "after the move");

    // progress reaches the run — and writes nothing to the canvas store
    const before = canvasStore.getState().nodes;
    const rev = canvasStore.getState().rev;
    t.emit({ type: "progress", taskId: t.submitted[0].taskId, pct: 42, note: "transcribing — 12 words" });
    expect(view("t0", runs).progress).toEqual({ pct: 42, note: "transcribing — 12 words" });
    expect(nodeStatusPresentation(view("t0", runs), "always").label).toBe("Transcribing 42%");
    expect(canvasStore.getState().nodes).toBe(before);
    expect(canvasStore.getState().rev).toBe(rev);

    // the worker's heartbeat verdict is the run's flag (only the python worker's, and it clears)
    expect(eventHub.listenerCount("worker.statusChanged")).toBe(listeners0 + 2); // each worker-riding run listens while it waits / runs
    eventHub.emit("worker.statusChanged", { workerId: "media-worker", state: "unresponsive" });
    await flush();
    expect(view("t0", runs).unresponsive).toBe(false);
    eventHub.emit("worker.statusChanged", { workerId: "python-worker", state: "unresponsive" });
    await flush();
    expect(view("t0", runs)).toMatchObject({ live: true, unresponsive: true });
    expect(view("t1", runs).unresponsive).toBe(true); // the queued one waits on the same stuck worker
    expect(nodeStatusPresentation(view("t0", runs), "always").label).toBe("Not responding");
    expect(canvasStore.getState().nodes).toBe(before); // a flag on the run, never node data
    eventHub.emit("worker.statusChanged", { workerId: "python-worker", state: "running" });
    await flush();
    expect(view("t0", runs).unresponsive).toBe(false);
    expectConsistent(canvasStore.getState().nodes, runs, "mid-run");

    // the result: the word card (one undo step), the outcome settled before the run leaves the registry
    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    const out = await first;
    expect(out.ok, JSON.stringify(out)).toBe(true);
    expect(out.ok && out.value).toMatchObject({ words: 1, language: "en" });
    expect(runs.activeForNode("t0")).toBeUndefined();
    const card0 = canvasStore.getState().nodes.find((n) => n.type === "py.transcript")!;
    expect((node("t0").data as Record<string, unknown>).lastRun).toMatchObject({ status: "done", note: "1 words · en", resultNodeId: card0.id });
    expect(view("t0", runs)).toMatchObject({ status: "done", live: false, note: "1 words · en" });
    // the queued one is next in the lane — still queued until its own started line
    expect(view("t1", runs)).toMatchObject({ status: "queued", live: true });
    expect(view("t1", runs).ahead ?? 0).toBe(0);
    expectConsistent(canvasStore.getState().nodes, runs, "t0 done, t1 queued");
    t.emit({ type: "started", taskId: t.submitted[1].taskId });
    expect(view("t1", runs).status).toBe("running");
    t.emit({ type: "result", taskId: t.submitted[1].taskId, ok: true, value: words });
    expect((await second).ok).toBe(true);
    expect(view("t1", runs)).toMatchObject({ status: "done", live: false });
    expect(canvasStore.getState().nodes.filter((n) => n.type === "py.transcript")).toHaveLength(2);
    expectConsistent(canvasStore.getState().nodes, runs, "both done");

    // undo: the word cards go (user edits), the outcomes stay (undo-transparent), the move goes last
    canvasStore.getState().undo();
    expect(canvasStore.getState().nodes.filter((n) => n.type === "py.transcript")).toHaveLength(1);
    expect(view("t1", runs).status).toBe("done");
    expectConsistent(canvasStore.getState().nodes, runs, "undo 1");
    canvasStore.getState().undo();
    expect(canvasStore.getState().nodes.filter((n) => n.type === "py.transcript")).toHaveLength(0);
    expect(view("t0", runs).status).toBe("done");
    expectConsistent(canvasStore.getState().nodes, runs, "undo 2");
    canvasStore.getState().undo();
    expect(node("v").position).toEqual({ x: 0, y: 0 });
    expectConsistent(canvasStore.getState().nodes, runs, "undo 3 (the move)");
    for (let i = 0; i < 3; i++) canvasStore.getState().redo();
    expect(canvasStore.getState().nodes.filter((n) => n.type === "py.transcript")).toHaveLength(2);
    expectConsistent(canvasStore.getState().nodes, runs, "redo x3");

    // nothing still listens: each executor disposed its heartbeat listener when its run ended
    expect(eventHub.listenerCount("worker.statusChanged")).toBe(listeners0);
    expect(runs.getRuns().active).toHaveLength(0);
  });

  it("a reload mid-run leaves nothing stale (the card reads idle in a fresh session), a reload after it keeps the outcome", async () => {
    const { bus, runs, t } = await setup();
    const p = bus.dispatch("py.transcribe", { nodeId: "t0" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    t.emit({ type: "progress", taskId: t.submitted[0].taskId, pct: 60, note: "almost" });
    expect(view("t0", runs)).toMatchObject({ status: "running", live: true });

    // the app closes mid-run: what is saved carries no live word, so the next session reads idle — never "running"
    const reload = () => {
      const fresh = createCanvasStore();
      fresh.getState().loadDoc(migrateDoc(canvasStore.getState().serialize()));
      return { nodes: fresh.getState().nodes, reg: createRunRegistry({ hub: createEventHub() }) };
    };
    const mid = reload();
    expectConsistent(mid.nodes, mid.reg, "reloaded mid-run");
    expect(viewOf(mid.nodes.find((n) => n.id === "t0")!, mid.reg)).toMatchObject({ status: "idle", live: false });

    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    expect((await p).ok).toBe(true);
    const after = reload();
    expectConsistent(after.nodes, after.reg, "reloaded after the run");
    expect(viewOf(after.nodes.find((n) => n.id === "t0")!, after.reg)).toMatchObject({ status: "done", live: false, note: "1 words · en" });
    expect(after.nodes.some((n) => n.type === "py.transcript")).toBe(true);
  });

  it("a canvas switch mid-run: the other canvas stays consistent, the outcome and the word card land in the canvas the run started on", async () => {
    const { runs, t } = await setup();
    const storage = getStorage();
    await storage.saveCanvas(canvasStore.getState().serialize()); // the canvas as the user left it
    const done = host!.executeNode(node("t0") as never, { canvasId: CANVAS }); // the card's Run
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    // the user switches to canvas B while the worker runs
    canvasStore.getState().loadDoc(doc("c-other", [{ id: "b1", type: "text", position: { x: 0, y: 0 }, data: { text: "B" } }]));
    expectConsistent(canvasStore.getState().nodes, runs, "canvas B mid-run");
    expect(runs.activeForNode("t0")?.status).toBe("running"); // the run goes on, off-canvas
    t.emit({ type: "progress", taskId: t.submitted[0].taskId, pct: 80, note: "nearly" });
    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    await done;
    await laneIdle();
    expect(canvasStore.getState().nodes.map((n) => n.id)).toEqual(["b1"]); // B untouched
    expectConsistent(canvasStore.getState().nodes, runs, "canvas B after the run");
    // back on the canvas it started on: the word card and the Done, nothing stale
    const stored = (await storage.loadCanvas(CANVAS))!;
    canvasStore.getState().loadDoc(migrateDoc(stored));
    expectConsistent(canvasStore.getState().nodes, runs, "back on the start canvas");
    expect(view("t0", runs)).toMatchObject({ status: "done", live: false, note: "1 words · en" });
    expect(canvasStore.getState().nodes.some((n) => n.type === "py.transcript")).toBe(true);
  });

  it("a cancel mid-run cancels the worker's task and settles the card cancelled — no word in its data", async () => {
    const { bus, runs, t } = await setup();
    const p = bus.dispatch("py.transcribe", { nodeId: "t0" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    expect(runs.cancelRun(runs.activeForNode("t0")!.runId)).toBe(true);
    const r = await p;
    expect(!r.ok && r.error.code).toBe("CANCELLED");
    expect(t.cancelled).toEqual([t.submitted[0].taskId]);
    expect(view("t0", runs)).toMatchObject({ status: "cancelled", live: false });
    expectConsistent(canvasStore.getState().nodes, runs, "after the cancel");
    expect(canvasStore.getState().nodes.some((n) => n.type === "py.transcript")).toBe(false);
  });
});
