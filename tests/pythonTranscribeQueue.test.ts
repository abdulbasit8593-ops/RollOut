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
import { executorFor } from "../src/kernel/registry/executors";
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
  const t = makeTransport();
  fake.client = createWorkerClient({ transport: t.transport });
  t.emit({ type: "hello", workerId: "python-worker", kinds: ["pyInfo", "probeAudio", "transcribe"], pid: 7, version: "0.1.0" });
  // one video on disk wired straight into three transcribers
  const tr = (id: string, y: number) => ({ id, type: "py.transcribe", position: { x: 600, y }, width: 280, height: 200, data: { model: "auto", language: "auto", separateVocals: "auto", status: "idle" } });
  const edge = (id: string, target: string) => ({ id, type: "flow", source: "v", sourceHandle: "out", target, targetHandle: "in", data: { kind: "ref", deletable: true, tone: "normal" } });
  canvasStore.getState().mutate(
    () => ({
      nodes: [{ id: "v", type: "asset", position: { x: 0, y: 0 }, width: 200, height: 300, data: { kind: "video", status: "ready", name: "clip", path: "C:/clip.mp4" } }, tr("t1", 0), tr("t2", 300), tr("t3", 600)] as never,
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
});
