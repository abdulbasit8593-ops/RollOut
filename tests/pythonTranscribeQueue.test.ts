/**
 * Status S2 — the worker wire's `started` line, end to end on the Transcribe
 * card: a transcription waits QUEUED in the lane `worker:python-worker`
 * (the Processes row reads "queued · 1 ahead" behind a busy worker) and turns
 * RUNNING only when the worker's `started` line arrives (client onStarted →
 * run.started()); a worker that never sends the line is started by its first
 * progress (the SDK's fallback). The worker client is the REAL one over a
 * fake transport; only the wiring seam and the desktop flag are mocked.
 */
import "fake-indexeddb/auto";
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
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { configureExecutorRunner, executorFor } from "../src/kernel/registry/executors";
import { canvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { manifest, activate } from "../src/plugins/python-models";
import { TRANSCRIBE_RUN } from "../src/plugins/python-models/executor";
import { runStatusPresentation } from "../src/canvas/status/presentation";
import "../src/canvas/nodeManifests";

const doc = (): CanvasDoc => ({ schemaVersion: SCHEMA_VERSION, id: "c-q", name: "q", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

function makeTransport() {
  let handler: ((evt: SupervisorEvent) => void) | null = null;
  const submitted: Array<{ taskId: string; kind: string; payload: unknown }> = [];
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
    cancel: async () => true,
  };
  return { transport, emit: (evt: SupervisorEvent) => handler?.(evt), submitted };
}

let host: ReturnType<typeof createPluginHost> | null = null;

async function setup() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const runs = createRunRegistry({ hub: createEventHub() });
  host = createPluginHost({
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
  host.register(manifest, activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  const h = host;
  configureExecutorRunner((node, opts) => h.executeNode(node, opts)); // what hostWiring installs: py.transcribe runs the card through the host
  const t = makeTransport();
  fake.client = createWorkerClient({ transport: t.transport });
  t.emit({ type: "hello", workerId: "python-worker", kinds: ["pyInfo", "probeAudio", "transcribe"], pid: 7, version: "0.1.0" });
  // one video on disk wired straight into three transcribers
  const tr = (id: string, y: number) => ({ id, type: "py.transcribe", position: { x: 600, y }, width: 280, height: 200, data: { model: "auto", language: "auto", separateVocals: "auto" } });
  const edge = (id: string, target: string) => ({ id, type: "flow", source: "v", sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } });
  canvasStore.getState().mutate(
    () => ({
      nodes: [{ id: "v", type: "asset", position: { x: 0, y: 0 }, width: 200, height: 300, data: { kind: "video", name: "clip", path: "C:/clip.mp4" } }, tr("t1", 0), tr("t2", 300), tr("t3", 600)] as never,
      edges: [edge("e1", "t1"), edge("e2", "t2"), edge("e3", "t3")] as never,
    }),
    { snapshot: false },
  );
  return { bus, runs, t };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const words = { language: "en", languageProb: 0.99, model: "large-v3", device: "cpu", words: [{ text: "hi", start: 0, end: 0.4 }], segments: [] };

beforeEach(() => canvasStore.getState().loadDoc(doc()));
afterEach(async () => {
  await host?.deactivate("python-models");
  host = null;
  configureExecutorRunner(null);
  fake.client?.stop();
  fake.client = null;
});

describe("the worker's started line moves a transcription from Queued to Running", () => {
  it("two transcriptions share the python-worker lane: the second reads 'queued · 1 ahead', each turns running only on its own started line", async () => {
    const { bus, runs, t } = await setup();
    expect(TRANSCRIBE_RUN).toEqual({ lane: "worker:python-worker", verb: "Transcribing" });
    const first = bus.dispatch("py.transcribe", { nodeId: "t1" });
    const second = bus.dispatch("py.transcribe", { nodeId: "t2" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(2));
    const [a, b] = t.submitted;
    const r1 = runs.activeForNode("t1")!;
    const r2 = runs.activeForNode("t2")!;
    expect(r1).toMatchObject({ status: "queued", lane: "worker:python-worker", verb: "Transcribing" });
    expect(r2).toMatchObject({ status: "queued", lane: "worker:python-worker", ahead: 1 });
    expect(runStatusPresentation(r2).label).toBe("Queued · 1 ahead");
    expect(runStatusPresentation(r1).label).toBe("Queued"); // first in the lane: nothing ahead
    // the worker takes the first task: Running; the second still waits behind it
    t.emit({ type: "started", taskId: a.taskId });
    expect(runs.activeForNode("t1")?.status).toBe("running");
    expect(runStatusPresentation(runs.activeForNode("t1")!).label).toBe("Transcribing"); // the run's verb, not "Running"
    expect(runs.activeForNode("t2")).toMatchObject({ status: "queued", ahead: 1 });
    t.emit({ type: "progress", taskId: a.taskId, pct: 40, note: "transcribing" });
    t.emit({ type: "result", taskId: a.taskId, ok: true, value: words });
    const out1 = await first;
    expect(out1.ok, JSON.stringify(out1)).toBe(true);
    // the first left the lane: the second is next — still QUEUED until its own started line
    expect(runs.activeForNode("t2")).toMatchObject({ status: "queued" });
    expect(runs.activeForNode("t2")?.ahead ?? 0).toBe(0);
    expect(runStatusPresentation(runs.activeForNode("t2")!).label).toBe("Queued");
    t.emit({ type: "started", taskId: b.taskId });
    t.emit({ type: "started", taskId: b.taskId }); // a repeated line is harmless
    expect(runs.activeForNode("t2")?.status).toBe("running");
    t.emit({ type: "result", taskId: b.taskId, ok: true, value: words });
    expect((await second).ok).toBe(true);
    expect(runs.activeForNode("t2")).toBeUndefined();
  });

  it("a worker that never sends the started line is started by its first progress (the fallback)", async () => {
    const { bus, runs, t } = await setup();
    const p = bus.dispatch("py.transcribe", { nodeId: "t3" });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    await flush();
    expect(runs.activeForNode("t3")?.status).toBe("queued");
    t.emit({ type: "progress", taskId: t.submitted[0].taskId, pct: 5, note: "loading the model" });
    expect(runs.activeForNode("t3")?.status).toBe("running");
    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    expect((await p).ok).toBe(true);
  });

  it("the card's own Run (executeNode) opens its run in the same lane, from the executor's registration", async () => {
    const { runs, t } = await setup();
    expect(executorFor("py.transcribe")?.runOpts).toEqual(TRANSCRIBE_RUN);
    const done = host!.executeNode({ id: "t1", type: "py.transcribe", data: {} });
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    expect(runs.activeForNode("t1")).toMatchObject({ status: "queued", lane: "worker:python-worker", verb: "Transcribing", kind: "py.execute" });
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    expect(runs.activeForNode("t1")?.status).toBe("running");
    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    await done;
    expect(runs.activeForNode("t1")).toBeUndefined();
  });

  it("a transcription started on canvas A that ends after a switch to B lands in A's stored document: the word card AND the transcriber's Done (C6)", async () => {
    const { getStorage } = await import("../src/storage/storage");
    const { armNodeOutcomeSink } = await import("../src/state/nodeOutcomeSink");
    const { laneIdle } = await import("../src/state/canvasLane");
    armNodeOutcomeSink();
    const { runs, t } = await setup();
    const storage = getStorage();
    // canvas A as it was saved when the user left it (an older save: the transcriber without its box cache)
    const saved = canvasStore.getState().serialize();
    await storage.saveCanvas({ ...saved, nodes: saved.nodes.map((n) => (n.id === "t1" ? { ...n, width: undefined, height: undefined } : n)) });
    const done = host!.executeNode({ id: "t1", type: "py.transcribe", data: {} }); // the card's Run: canvas A captured now
    await vi.waitFor(() => expect(t.submitted).toHaveLength(1));
    // the user switches to canvas B while the worker runs
    canvasStore.getState().loadDoc({ ...doc(), id: "c-b", name: "b", nodes: [{ id: "b1", type: "text", position: { x: 0, y: 0 }, data: { text: "B" } }] });
    t.emit({ type: "started", taskId: t.submitted[0].taskId });
    t.emit({ type: "result", taskId: t.submitted[0].taskId, ok: true, value: words });
    const out = await done;
    await laneIdle();
    expect(out?.value).toMatchObject({ words: 1, language: "en" });
    expect(runs.activeForNode("t1")).toBeUndefined();
    // B is untouched
    expect(canvasStore.getState().id).toBe("c-b");
    expect(canvasStore.getState().nodes.map((n) => n.id)).toEqual(["b1"]);
    // A's stored document has the word card, its result edge and the transcriber's outcome
    const a = (await storage.loadCanvas("c-q"))!;
    const card = a.nodes.find((n) => n.type === "py.transcript")!;
    expect(card).toBeDefined();
    expect(card.data).toMatchObject({ transcriberId: "t1", sourceNodeId: "v", language: "en" });
    expect(a.edges.some((e) => e.source === "t1" && e.target === card.id)).toBe(true);
    // placed where the open canvas would put it: right of the transcriber's DECLARED box (300 wide), not a fallback width
    const tx = a.nodes.find((n) => n.id === "t1")!;
    expect(card.position).toEqual({ x: tx.position.x + 320 + 60, y: tx.position.y });
    const lastRun = (a.nodes.find((n) => n.id === "t1")!.data as { lastRun?: unknown }).lastRun;
    expect(lastRun).toMatchObject({ status: "done", kind: "py.execute", note: "1 words · en", resultNodeId: card.id });
  });
});
