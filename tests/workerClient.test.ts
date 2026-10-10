/**
 * Phase 11: the kernel worker client over a fake transport — the availability
 * state machine (hello / crashed / dead / unavailable), taskId correlation out
 * of order, WORKER_GONE on crash, the per-task timeout, the in-flight cap, and
 * the hashFile digest-shape guard.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SupervisorEvent, WorkerMetrics } from "../src/kernel/protocol/worker";
import { createWorkerClient, type WorkerTransport } from "../src/kernel/workers/client";
import { createTauriWorkerTransport, onWorkerMetrics } from "../src/platform/workerBridge";
import { applyWorkerEvent, applyWorkerMetrics, resetWorkers, seedWorkers, subscribeWorkers, workerRows, workersDisabled, workersVersion } from "../src/worker/workersStore";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

// The platform transport is testable because the Tauri modules are mocked —
// nothing else in this file touches them (the agentBridge.test pattern).
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

function makeFakeTransport() {
  let handler: ((evt: SupervisorEvent) => void) | null = null;
  const submitted: Array<{ taskId: string; kind: string; payload: unknown }> = [];
  let failSubmit: string | null = null;
  const transport: WorkerTransport = {
    onEvent(cb) {
      handler = cb;
      return () => {
        handler = null;
      };
    },
    submit: async (task) => {
      if (failSubmit) throw new Error(failSubmit);
      submitted.push(task);
    },
  };
  return {
    transport,
    emit: (evt: SupervisorEvent) => handler?.(evt),
    submitted,
    setFailSubmit: (msg: string | null) => {
      failSubmit = msg;
    },
  };
}

const hello = (): SupervisorEvent => ({ type: "hello", workerId: "media-worker", kinds: ["hashFile", "probeMeta"], pid: 4242, version: "0.1.0" });
const result = (taskId: string, value: unknown): SupervisorEvent => ({ type: "result", taskId, ok: true, value });

describe("the worker client", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts unavailable, becomes available on hello, and refuses requests before that", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    expect(c.state()).toBe("starting");
    expect(c.available()).toBe(false);
    await expect(c.request("hashFile", {})).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
    f.emit(hello());
    expect(c.available()).toBe(true);
    c.stop();
  });

  it("correlates out-of-order results by taskId; a worker error carries its own code", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    f.emit(hello());
    const a = c.request("hashFile", { path: "a" });
    const b = c.request("hashFile", { path: "b" });
    expect(f.submitted).toHaveLength(2);
    const [ta, tb] = f.submitted.map((t) => t.taskId);
    f.emit(result(tb, { hash: "b".repeat(64) }));
    await expect(b).resolves.toEqual({ hash: "b".repeat(64) });
    f.emit({ type: "result", taskId: ta, ok: false, error: { code: "ENOENT", message: "no such file" } });
    await expect(a).rejects.toMatchObject({ code: "ENOENT" });
    f.emit(result("ghost", {})); // late/unknown result — benign
    c.stop();
  });

  it("a crash rejects the tasks the worker had STARTED with WORKER_GONE, parks the ones still waiting, and the restart's hello re-submits them in order; dead rejects the parked ones too", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    f.emit(hello());
    const running = c.request("hashFile", { path: "x" });
    const waiting1 = c.request("hashFile", { path: "y" });
    const waiting2 = c.request("hashFile", { path: "z" });
    f.emit({ type: "started", taskId: f.submitted[0].taskId });
    f.emit({ type: "crashed", workerId: "media-worker", code: 1, stderrTail: "boom", willRestart: true, restarts: 1 });
    await expect(running).rejects.toMatchObject({ code: "WORKER_GONE" });
    expect(c.state()).toBe("starting");
    expect(f.submitted).toHaveLength(3); // nothing re-submitted while the worker is down
    f.emit(hello());
    expect(c.available()).toBe(true);
    // the restart took the two waiting tasks again, the same ids, in order
    expect(f.submitted.slice(3).map((t) => [t.taskId, t.payload])).toEqual([
      [f.submitted[1].taskId, { path: "y" }],
      [f.submitted[2].taskId, { path: "z" }],
    ]);
    f.emit(result(f.submitted[1].taskId, { hash: "y".repeat(64) }));
    await expect(waiting1).resolves.toEqual({ hash: "y".repeat(64) });
    // a second crash before the last one started: parked again; the FINAL crash (no restart) rejects it
    f.emit({ type: "crashed", workerId: "media-worker", code: 1, stderrTail: "boom", willRestart: true, restarts: 2 });
    f.emit({ type: "crashed", workerId: "media-worker", code: 1, stderrTail: "boom", willRestart: false, restarts: 3 });
    await expect(waiting2).rejects.toMatchObject({ code: "WORKER_GONE" });
    f.emit({ type: "dead", workerId: "media-worker" });
    expect(c.state()).toBe("dead");
    await expect(c.request("hashFile", {})).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
    c.stop();
  });

  it("a parked task keeps no timer while the worker is down and times out from the re-submit; a manual kill carries the flag through", async () => {
    vi.useFakeTimers();
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport, taskTimeoutMs: 1000 });
    f.emit(hello());
    const p = c.request("hashFile", { path: "q" });
    const seen: SupervisorEvent[] = [];
    c.onStatus((e) => seen.push(e));
    f.emit({ type: "crashed", workerId: "media-worker", code: null, stderrTail: "", willRestart: true, restarts: 1, manual: true });
    await vi.advanceTimersByTimeAsync(5000); // far past the task's own timeout — parked tasks do not time out
    let settled = false;
    void p.then(() => (settled = true), () => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    f.emit(hello());
    await vi.advanceTimersByTimeAsync(1001); // the re-submitted task gets a fresh timeout
    await expect(p).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(seen[0]).toMatchObject({ type: "crashed", manual: true });
    c.stop();
  });

  it("times a task out, caps in-flight tasks, and surfaces a submit failure", async () => {
    vi.useFakeTimers();
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport, taskTimeoutMs: 1000, maxInFlight: 2 });
    f.emit(hello());
    const slow = c.request("hashFile", {});
    const also = c.request("hashFile", {});
    // attach the rejection handlers BEFORE the clock fires — a bare timeout is an unhandled rejection
    const slowAssert = expect(slow).rejects.toMatchObject({ code: "TIMEOUT" });
    const alsoAssert = expect(also).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(c.request("hashFile", {})).rejects.toMatchObject({ code: "WORKER_BUSY" });
    await vi.advanceTimersByTimeAsync(1000);
    await slowAssert;
    await alsoAssert;
    f.setFailSubmit("ipc down");
    await expect(c.request("hashFile", {})).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
    c.stop();
  });

  it("hashFile validates the digest shape and unavailable narrates the fallback", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    f.emit(hello());
    const good = c.hashFile("C:/a.mp4", 123);
    f.emit(result(f.submitted[0].taskId, { hash: "a".repeat(64) }));
    await expect(good).resolves.toBe("a".repeat(64));
    expect(f.submitted[0]).toMatchObject({ kind: "hashFile", payload: { path: "C:/a.mp4", size: 123 } });
    const bad = c.hashFile("C:/a.mp4", 123);
    f.emit(result(f.submitted[1].taskId, { hash: "short" }));
    await expect(bad).rejects.toMatchObject({ code: "WORKER_ERROR" });
    f.emit({ type: "unavailable", reason: "no binary" });
    expect(c.state()).toBe("unavailable");
    c.stop();
  });

  it("status subscribers see every event and a throwing one never breaks the client", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    const seen: string[] = [];
    c.onStatus(() => {
      throw new Error("bad listener");
    });
    const off = c.onStatus((e) => seen.push(e.type));
    f.emit(hello());
    f.emit({ type: "unresponsive", workerId: "media-worker", missedMs: 1500 });
    f.emit({ type: "responsive", workerId: "media-worker" });
    expect(seen).toEqual(["hello", "unresponsive", "responsive"]);
    expect(c.available()).toBe(true);
    off();
    c.stop();
  });
});

// ---------------------------------------------------------------------------
// The Tauri transport (mocked modules) + the Processes workers store.
// ---------------------------------------------------------------------------

describe("the Tauri worker transport", () => {
  it("listens on worker://event, forwards payloads, and survives the dispose-before-resolve race", async () => {
    const un = vi.fn();
    let eventCb: ((e: { payload: SupervisorEvent }) => void) | null = null;
    vi.mocked(listen).mockImplementation(((name: string, cb: (e: { payload: SupervisorEvent }) => void) => {
      expect(name).toBe("worker://event");
      eventCb = cb;
      return Promise.resolve(un);
    }) as never);
    const t = createTauriWorkerTransport();
    const seen: SupervisorEvent[] = [];
    const stop = t.onEvent((e) => seen.push(e));
    await Promise.resolve();
    eventCb!({ payload: hello() });
    expect(seen).toHaveLength(1);
    // the zod schema is the wire authority — an off-protocol payload is DROPPED
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    eventCb!({ payload: { type: "hello", nonsense: true } as never });
    expect(seen).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    stop();
    expect(un).toHaveBeenCalledTimes(1);
    // the race: stop() before listen resolves still detaches
    const un2 = vi.fn();
    let resolveListen: (u: () => void) => void = () => {};
    vi.mocked(listen).mockImplementation((() => new Promise((r) => (resolveListen = r))) as never);
    const stop2 = createTauriWorkerTransport().onEvent(() => {});
    stop2();
    resolveListen(un2);
    await Promise.resolve();
    expect(un2).toHaveBeenCalledTimes(1);
  });

  it("submit rides the worker_task invoke; metrics listen on worker://metrics", async () => {
    vi.mocked(listen).mockImplementation((() => Promise.resolve(vi.fn())) as never);
    const t = createTauriWorkerTransport();
    await t.submit({ taskId: "t1", kind: "hashFile", payload: { path: "p", size: 1 } });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("worker_task", { taskId: "t1", kind: "hashFile", payload: { path: "p", size: 1 } });
    const names: string[] = [];
    vi.mocked(listen).mockImplementation(((name: string) => {
      names.push(name);
      return Promise.resolve(vi.fn());
    }) as never);
    onWorkerMetrics(() => {});
    expect(names).toEqual(["worker://metrics"]);
  });
});

describe("the workers store", () => {
  afterEach(() => resetWorkers());

  it("seeds from get_worker_info and patches rows through the lifecycle + metrics", () => {
    seedWorkers({ running: true, workers: [{ workerId: "media-worker", pid: 7, state: "running", restarts: 0, kinds: ["hashFile"], version: "0.1.0", uptimeMs: 5, reason: "" }] });
    expect(workerRows()).toHaveLength(1);
    expect(workersDisabled()).toBe(false);
    applyWorkerEvent({ type: "unresponsive", workerId: "media-worker", missedMs: 1600 });
    expect(workerRows()[0].state).toBe("unresponsive");
    applyWorkerEvent({ type: "responsive", workerId: "media-worker" });
    expect(workerRows()[0].state).toBe("running");
    const m: WorkerMetrics = { workerId: "media-worker", pid: 7, cpu: 1.5, rssBytes: 9000, uptimeMs: 1234 };
    applyWorkerMetrics(m);
    expect(workerRows()[0]).toMatchObject({ cpu: 1.5, rssBytes: 9000, uptimeMs: 1234 });
    // a crash stops the metrics with the process — a frozen CPU% would lie
    applyWorkerEvent({ type: "crashed", workerId: "media-worker", code: 9, stderrTail: "x", willRestart: true, restarts: 1 });
    expect(workerRows()[0]).toMatchObject({ state: "crashed", restarts: 1, cpu: undefined, rssBytes: undefined });
    // spawned is only "starting" — the hello brings kinds/version and "running"
    applyWorkerEvent({ type: "spawned", workerId: "media-worker", pid: 8, restarts: 1 });
    expect(workerRows()[0]).toMatchObject({ state: "starting", pid: 8 });
    applyWorkerEvent(hello());
    expect(workerRows()[0].state).toBe("running");
    applyWorkerEvent({ type: "dead", workerId: "media-worker" });
    expect(workerRows()[0].state).toBe("dead");
  });

  it("a final crash (willRestart false) is recorded dead, and subscribers are notified", () => {
    let notified = 0;
    const before = workersVersion();
    const off = subscribeWorkers(() => notified++);
    applyWorkerEvent({ type: "crashed", workerId: "media-worker", code: 1, stderrTail: "", willRestart: false, restarts: 4 });
    expect(workerRows()[0].state).toBe("dead");
    expect(notified).toBeGreaterThan(0);
    expect(workersVersion()).toBeGreaterThan(before);
    off();
  });

  it("disabled means BCV_WORKER_DISABLE; an unavailable event is a ROW with the honest reason", () => {
    seedWorkers({ running: false, workers: [] });
    expect(workersDisabled()).toBe(true);
    resetWorkers();
    applyWorkerEvent({ type: "unavailable", reason: "no binary — run scripts/build-worker.mjs" });
    expect(workersDisabled()).toBe(false);
    expect(workerRows()[0]).toMatchObject({ state: "unavailable", reason: "no binary — run scripts/build-worker.mjs" });
  });
});

describe("PY-1: a table of workers, progress, cancel, per-task timeouts", () => {
  const pyHello = (): SupervisorEvent => ({ type: "hello", workerId: "python-worker", kinds: ["pyInfo", "probeAudio", "transcribe"], pid: 777, version: "0.1.0" });

  it("availability is per worker; a kind routes to the worker that declared it; a crash rejects only that worker's tasks", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    f.emit(hello());
    expect(c.available()).toBe(true); // the media worker (the Phase 11 callers)
    expect(c.available("python-worker")).toBe(false);
    expect(c.workerFor("transcribe")).toBeNull();
    await expect(c.request("transcribe", {})).rejects.toMatchObject({ code: "WORKER_UNAVAILABLE" });
    f.emit(pyHello());
    expect(c.available("python-worker")).toBe(true);
    expect(c.workerFor("transcribe")).toBe("python-worker");
    const hash = c.request("hashFile", { path: "a", size: 1 });
    const tr = c.request("transcribe", { path: "v.mp4" });
    f.emit({ type: "started", taskId: f.submitted[1].taskId }); // the transcription had begun: it dies with the process
    f.emit({ type: "crashed", workerId: "python-worker", code: 1, stderrTail: "boom", willRestart: true, restarts: 1 });
    await expect(tr).rejects.toMatchObject({ code: "WORKER_GONE" });
    expect(c.state("python-worker")).toBe("starting");
    expect(c.available()).toBe(true); // the media worker is untouched
    f.emit(result(f.submitted[0].taskId, { hash: "x".repeat(64) }));
    await expect(hash).resolves.toEqual({ hash: "x".repeat(64) });
    f.emit({ type: "unavailable", workerId: "python-worker", reason: "no venv" });
    expect(c.state("python-worker")).toBe("unavailable");
  });

  it("progress reaches the caller; an abort signal cancels through the transport and rejects CANCELLED; a timeout override applies", async () => {
    vi.useFakeTimers();
    const cancelled: string[] = [];
    const f = makeFakeTransport();
    f.transport.cancel = async (id) => {
      cancelled.push(id);
      return true;
    };
    const c = createWorkerClient({ transport: f.transport, taskTimeoutMs: 1000 });
    f.emit(pyHello());
    const notes: string[] = [];
    const ac = new AbortController();
    const p = c.request("transcribe", { path: "v.mp4" }, { timeoutMs: 60_000, onProgress: (x) => notes.push(`${x.pct ?? "?"}:${x.note ?? ""}`), signal: ac.signal });
    const id = f.submitted.at(-1)!.taskId;
    f.emit({ type: "progress", taskId: id, pct: 35, note: "transcribing" });
    expect(notes).toEqual(["35:transcribing"]);
    vi.advanceTimersByTime(5_000); // past the client default, inside the override
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: "CANCELLED" });
    expect(cancelled).toEqual([id]);
    expect(await c.cancel("task_nope")).toBe(true); // the transport answers; nothing pending to reject
    // a timed-out task is cancelled on the worker too
    const q = c.request("transcribe", {}, { timeoutMs: 100 });
    const qid = f.submitted.at(-1)!.taskId;
    vi.advanceTimersByTime(150);
    await expect(q).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(cancelled).toContain(qid);
  });

  it("status S2: a 'started' line calls onStarted exactly once and settles nothing; a worker that never sends it still resolves", async () => {
    const f = makeFakeTransport();
    const c = createWorkerClient({ transport: f.transport });
    f.emit(pyHello());
    const seen: string[] = [];
    let starts = 0;
    c.onStatus((e) => seen.push(e.type));
    const p = c.request("transcribe", { path: "v.mp4" }, { onStarted: () => starts++ });
    const id = f.submitted.at(-1)!.taskId;
    f.emit({ type: "started", taskId: "task_other" }); // someone else's task — benign
    expect(starts).toBe(0);
    f.emit({ type: "started", taskId: id });
    f.emit({ type: "started", taskId: id }); // a repeated line never calls twice
    expect(starts).toBe(1);
    expect(seen.filter((t) => t === "started")).toHaveLength(3); // narration listeners still see every line
    f.emit(result(id, { words: [] }));
    await expect(p).resolves.toEqual({ words: [] });
    f.emit({ type: "started", taskId: id }); // a late line after the result — benign
    expect(starts).toBe(1);
    // the media worker never sends the line: no onStarted, the task still resolves
    f.emit(hello());
    let mediaStarts = 0;
    const h = c.request("hashFile", { path: "a", size: 1 }, { onStarted: () => mediaStarts++ });
    f.emit({ type: "progress", taskId: f.submitted.at(-1)!.taskId, pct: 50 });
    f.emit(result(f.submitted.at(-1)!.taskId, { hash: "h".repeat(64) }));
    await expect(h).resolves.toEqual({ hash: "h".repeat(64) });
    expect(mediaStarts).toBe(0);
  });
});

