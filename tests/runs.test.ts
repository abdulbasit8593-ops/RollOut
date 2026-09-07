import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry, RECENT_LIMIT } from "../src/kernel/runs/runRegistry";
import { LEGAL_TRANSITIONS, RUN_STATUSES, type RunStatus } from "../src/kernel/protocol/status";
import { queueStats, submitJob } from "../src/plugins/gen-kit/jobQueue";
import { setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { flowTransport } from "../src/plugins/google-flow-nodes/client";
import { isCancellation } from "../src/plugins/gen-kit/transport";
import { useTerminal } from "../src/plugins/terminal/store";
import { useApp } from "../src/state/appStore";
import { getTab, registerTab } from "../src/kernel/registry/ui";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { eventHub } from "../src/kernel/events/hub";
import { setEngineMode } from "../src/plugins/gen-kit/engine";
import { generateImages, generateVideos } from "../src/plugins/gen-kit/genFeature";
import { canvasStore } from "../src/state/canvasStore";
import { ingestFiles, ingestStats } from "../src/state/controller";
import { migrateDoc } from "../src/storage/migrations";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";
import { kernel } from "../src/commands/kernelWiring";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

function emptyDoc(id = "c-runs"): CanvasDoc {
  return { schemaVersion: SCHEMA_VERSION, id, name: "runs", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
}
const cardStatus = (id: string) => (canvasStore.getState().nodes.find((n) => n.id === id)?.data as { status?: string; error?: string } | undefined);

/** A job that holds a queue slot until released — the afterEach releases leftovers, because a leaked slot would wedge the module-level queue for every later test. */
const releasers: (() => void)[] = [];
function hog(label = "hog"): () => void {
  let release!: () => void;
  void submitJob({ label, run: () => new Promise<void>((r) => (release = r)) });
  const fn = () => release();
  releasers.push(fn);
  return fn;
}
const offs: (() => void)[] = [];
beforeEach(() => {
  expect(queueStats(), "a previous test leaked a queue slot").toEqual({ running: 0, queued: 0 });
});
afterEach(async () => {
  for (const r of releasers.splice(0)) r();
  for (const off of offs.splice(0)) off();
  await new Promise((r) => setTimeout(r, 0)); // released hogs settle before the next leak check
  eventHub.flushThrottled();
});


const errorEntries = () => useTerminal.getState().entries.filter((e) => e.level === "error");
const infoLine = (re: RegExp) => useTerminal.getState().entries.some((e) => e.level === "info" && re.test(e.text));

/** A registry on its own hub with a controllable clock. */
function makeRegistry() {
  const hub = createEventHub({ guardPayloads: true });
  let t = 1_000;
  const clock = { now: () => t, tick: (ms: number) => (t += ms) };
  const reg = createRunRegistry({ hub, now: clock.now });
  const events: { name: string; payload: Record<string, unknown>; ctx?: Record<string, unknown> }[] = [];
  hub.on("run.*", (e) => events.push({ name: e.name, payload: e.payload as Record<string, unknown>, ctx: e.ctx as Record<string, unknown> | undefined }));
  return { hub, reg, clock, events };
}

describe("run registry — lifecycle the kernel guarantees (P4.1)", () => {
  it("createRun starts queued, emits run.created with the correlation ids in ctx", async () => {
    const { reg, events } = makeRegistry();
    const run = reg.createRun({ kind: "gen.image", label: "image x", nodeId: "n1", canvasId: "c1", commandId: "cmd_1" });
    expect(run.status).toBe("queued");
    expect(run.runId).toMatch(/^run_/);
    expect(run.createdAt).toBe(1_000);
    await Promise.resolve();
    expect(events).toEqual([
      { name: "run.created", payload: { runId: run.runId, kind: "gen.image", label: "image x", nodeId: "n1", canvasId: "c1", commandId: "cmd_1" }, ctx: { runId: run.runId, nodeId: "n1", canvasId: "c1", commandId: "cmd_1" } },
    ]);
    expect(reg.getRuns().active.map((r) => r.runId)).toEqual([run.runId]);
  });

  it("Phase 12: a run carries projectId + runKey when given, and the ctx names the project", async () => {
    const { reg, events } = makeRegistry();
    const run = reg.createRun({ kind: "gen.image", label: "i", projectId: "p1", runKey: "k1" });
    expect(run.projectId).toBe("p1");
    expect(run.runKey).toBe("k1");
    const view = reg.getRun(run.runId)!;
    expect(view.projectId).toBe("p1");
    expect(view.runKey).toBe("k1");
    await Promise.resolve();
    expect(events[0].ctx).toMatchObject({ projectId: "p1" });
    // without them, nothing is invented (compact drops undefined — toEqual-friendly)
    const bare = reg.createRun({ kind: "t.x", label: "x" });
    expect("projectId" in bare).toBe(false);
    expect("runKey" in bare).toBe(false);
  });

  it("Phase 11: setUnresponsive stores the flag on an ACTIVE run only, clears cleanly, and ignores the finished/unknown", () => {
    const { reg } = makeRegistry();
    const run = reg.createRun({ kind: "worker.task", label: "hash" });
    reg.setUnresponsive(run.runId, true);
    expect(reg.getRun(run.runId)!.unresponsive).toBe(true);
    reg.setUnresponsive(run.runId, false);
    expect("unresponsive" in reg.getRun(run.runId)!).toBe(false); // deleted, not false — toEqual-friendly
    reg.transition(run.runId, "failed", new Error("x"));
    reg.setUnresponsive(run.runId, true); // finished — the verdict arrived too late
    expect("unresponsive" in reg.getRun(run.runId)!).toBe(false);
    reg.setUnresponsive("run_ghost", true); // unknown — ignored, no throw
  });

  it("transition follows the protocol matrix exactly — every illegal pair throws BAD_TRANSITION", () => {
    for (const from of RUN_STATUSES) {
      for (const to of RUN_STATUSES) {
        const { reg } = makeRegistry();
        const run = reg.createRun({ kind: "t.x", label: "x" });
        // walk the record to `from` through legal steps
        if (from === "running" || from === "done") reg.transition(run.runId, "running");
        if (from !== "queued" && from !== "running") reg.transition(run.runId, from as RunStatus);
        const legal = LEGAL_TRANSITIONS[from].includes(to);
        const attempt = () => reg.transition(run.runId, to);
        if (legal) {
          expect(attempt).not.toThrow();
          expect(reg.getRun(run.runId)?.status).toBe(to);
        } else expect(attempt).toThrowError(expect.objectContaining({ code: "BAD_TRANSITION" }));
      }
    }
  });

  it("running stamps startedAt; a terminal status stamps endedAt, moves the run to recent, emits statusChanged then finished", async () => {
    const { reg, clock, events } = makeRegistry();
    const run = reg.createRun({ kind: "gen.video", label: "v", nodeId: "n2" });
    clock.tick(50);
    reg.transition(run.runId, "running");
    expect(reg.getRuns().active[0]?.startedAt).toBe(1_050);
    clock.tick(200);
    reg.transition(run.runId, "done");
    expect(reg.getRuns().active).toEqual([]);
    const recent = reg.getRuns().recent;
    expect(recent).toHaveLength(1);
    expect(recent[0]).toMatchObject({ runId: run.runId, status: "done", startedAt: 1_050, endedAt: 1_250 });
    await Promise.resolve();
    expect(events.map((e) => e.name)).toEqual(["run.created", "run.statusChanged", "run.statusChanged", "run.finished"]);
    expect(events[3].payload).toEqual({ runId: run.runId, kind: "gen.video", status: "done", waitedMs: 50, durationMs: 200 });
  });

  it("a failure carries a PLAIN error object (never a class instance) on the record and on the events", async () => {
    const { reg, events } = makeRegistry();
    const run = reg.createRun({ kind: "gen.image", label: "i" });
    class Boom extends Error {
      code = "NETWORK";
      detail = "checklist";
    }
    reg.transition(run.runId, "failed", new Boom("Could not reach FlowPilot."));
    const rec = reg.getRuns().recent[0];
    expect(rec.error).toEqual({ code: "NETWORK", message: "Could not reach FlowPilot.", detail: "checklist" });
    expect(Object.getPrototypeOf(rec.error)).toBe(Object.prototype);
    await Promise.resolve();
    const failed = events.find((e) => e.name === "run.statusChanged" && e.payload.status === "failed");
    expect(failed?.payload.error).toEqual({ code: "NETWORK", message: "Could not reach FlowPilot.", detail: "checklist" });
  });

  it("keeps only the last RECENT_LIMIT finished runs (oldest dropped)", () => {
    const { reg } = makeRegistry();
    for (let i = 0; i < RECENT_LIMIT + 5; i++) {
      const r = reg.createRun({ kind: "t.x", label: `r${i}` });
      reg.transition(r.runId, "cancelled");
    }
    const recent = reg.getRuns().recent;
    expect(recent).toHaveLength(RECENT_LIMIT);
    expect(recent[0].label).toBe(`r${RECENT_LIMIT + 4}`); // newest first
    expect(recent.at(-1)?.label).toBe("r5");
  });

  it("progress enriches the record, beats the heartbeat and emits run.progress throttled (last value wins); a finish flushes it first", async () => {
    vi.useFakeTimers();
    try {
      const { reg, events } = makeRegistry();
      const run = reg.createRun({ kind: "gen.image", label: "i" });
      reg.transition(run.runId, "running");
      reg.progress(run.runId, 10, "submitted");
      vi.advanceTimersByTime(100); // the throttle window closes → the timer delivers pct 10
      reg.progress(run.runId, 20, "still queued at Google, 5 s");
      expect(reg.getRuns().active[0].progress).toEqual({ pct: 20, note: "still queued at Google, 5 s" });
      reg.transition(run.runId, "done"); // pct 20 is still pending → flushed BEFORE statusChanged/finished
      vi.useRealTimers();
      await Promise.resolve();
      const names = events.map((e) => e.name);
      expect(names).toEqual(["run.created", "run.statusChanged", "run.progress", "run.progress", "run.statusChanged", "run.finished"]);
      expect(events[2].payload).toEqual({ runId: run.runId, pct: 10, note: "submitted" });
      expect(events[3].payload).toEqual({ runId: run.runId, pct: 20, note: "still queued at Google, 5 s" });
      // a late progress for a finished/unknown run is ignored, never thrown
      expect(() => reg.progress(run.runId, 99, "late")).not.toThrow();
      expect(() => reg.progress("run_nope", 1)).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stalled is derived at read time: running + no heartbeat for staleAfterMs (F6)", () => {
    const { reg, clock } = makeRegistry();
    const run = reg.createRun({ kind: "gen.video", label: "v" });
    reg.transition(run.runId, "running");
    clock.tick(119_000);
    expect(reg.getRuns().active[0].stalled).toBe(false);
    clock.tick(2_000);
    expect(reg.getRuns().active[0].stalled).toBe(true);
    reg.progress(run.runId, undefined, "still queued at Google, 121 s"); // a beat clears it
    expect(reg.getRuns().active[0].stalled).toBe(false);
    clock.tick(30_000);
    expect(reg.getRuns({ staleAfterMs: 10_000 }).active[0].stalled).toBe(true);
    // queued runs never stall (they are waiting for a slot, not for a signal)
    const waiting = reg.createRun({ kind: "gen.video", label: "w" });
    clock.tick(600_000);
    expect(reg.getRuns().active.find((r) => r.runId === waiting.runId)?.stalled).toBe(false);
  });

  it("attachCancel / cancelRun / cancelByNode / cancelAll invoke the owner's cancel; probes without one are reported as not cancellable", () => {
    const { reg } = makeRegistry();
    const a = reg.createRun({ kind: "gen.image", label: "a", nodeId: "nA" });
    const b = reg.createRun({ kind: "gen.image", label: "b", nodeId: "nA" }); // newer run on the same node
    const probe = reg.createRun({ kind: "ingest.probe", label: "clip.mp4", nodeId: "nP" });
    const cancelA = vi.fn();
    const cancelB = vi.fn();
    reg.attachCancel(a.runId, cancelA);
    reg.attachCancel(b.runId, cancelB);
    expect(reg.getRuns().active.map((r) => r.cancellable)).toEqual([true, true, false]);
    expect(reg.cancelByNode("nA")?.runId).toBe(b.runId); // newest active run on the node
    expect(cancelB).toHaveBeenCalledTimes(1);
    expect(cancelA).not.toHaveBeenCalled();
    expect(reg.cancelByNode("nP")).toBeUndefined(); // no cancel attached
    expect(reg.cancelByNode("nZ")).toBeUndefined();
    expect(reg.cancelRun(probe.runId)).toBe(false);
    expect(reg.cancelRun("run_nope")).toBe(false);
    expect(reg.cancelAll()).toBe(2); // a + b (b again — the owner's abort is idempotent)
    expect(cancelA).toHaveBeenCalledTimes(1);
    expect(cancelB).toHaveBeenCalledTimes(2);
    reg.transition(a.runId, "cancelled");
    expect(reg.getRuns().recent[0].cancellable).toBe(false); // a finished run drops its cancel (review M1)
    expect(reg.cancelRun(a.runId)).toBe(false);
  });

  it("unknown ids: transition throws NOT_FOUND; attachCancel throws NOT_FOUND", () => {
    const { reg } = makeRegistry();
    expect(() => reg.transition("run_nope", "running")).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
    expect(() => reg.attachCancel("run_nope", () => undefined)).toThrowError(expect.objectContaining({ code: "NOT_FOUND" }));
  });

  it("getRuns returns copies — mutating a result never touches the registry", () => {
    const { reg } = makeRegistry();
    const run = reg.createRun({ kind: "t.x", label: "x" });
    const view = reg.getRuns().active[0];
    (view as { status: RunStatus }).status = "done";
    expect(reg.getRun(run.runId)?.status).toBe("queued");
  });
});

describe("cancellation plumbing — the queue observes the owner's signal (P4.3, F1)", () => {
  afterEach(() => {
    setFlowConfig({ concurrency: 2, pollIntervalMs: 2500, baseUrl: "http://127.0.0.1:8001" });
    vi.unstubAllGlobals();
  });

  it("cancel while waiting: the job leaves its lane, run() is never invoked, phase cancelled, an INFO line, zero error entries", async () => {
    setFlowConfig({ concurrency: 1 });
    useTerminal.getState().clear();
    let releaseBlocker!: () => void;
    const blocker = submitJob({ label: "blocker", run: () => new Promise<void>((r) => (releaseBlocker = r)) });
    releasers.push(() => releaseBlocker());
    const ctrl = new AbortController();
    const run = vi.fn(async () => "never");
    const phases: string[] = [];
    const victim = submitJob({ label: "victim", signal: ctrl.signal, run, onPhase: (ph) => phases.push(ph) });
    expect(queueStats()).toEqual({ running: 1, queued: 1 });
    ctrl.abort();
    await expect(victim).rejects.toSatisfy(isCancellation);
    expect(run).not.toHaveBeenCalled();
    expect(phases).toEqual(["queued", "cancelled"]);
    expect(queueStats()).toEqual({ running: 1, queued: 0 });
    releaseBlocker();
    await blocker;
    expect(queueStats()).toEqual({ running: 0, queued: 0 });
    expect(errorEntries()).toEqual([]);
    expect(infoLine(/cancelled victim while waiting/)).toBe(true);
  });

  it("cancel while running: the slot frees at once (the next job starts), the late transport settle is dropped — no double decrement", async () => {
    setFlowConfig({ concurrency: 1 });
    useTerminal.getState().clear();
    let settleLate!: (v: string) => void;
    const ctrl = new AbortController();
    const phases: string[] = [];
    const slow = submitJob<string>({
      label: "slow",
      signal: ctrl.signal,
      onPhase: (ph) => phases.push(ph),
      run: (jctx) => {
        expect(jctx.signal).toBe(ctrl.signal);
        return new Promise<string>((r) => (settleLate = r));
      },
    });
    expect(queueStats()).toEqual({ running: 1, queued: 0 });
    const next = submitJob({ label: "next", run: async () => "ok" });
    expect(queueStats()).toEqual({ running: 1, queued: 1 });
    ctrl.abort();
    await expect(slow).rejects.toSatisfy(isCancellation);
    expect(phases).toEqual(["queued", "generating", "cancelled"]);
    await expect(next).resolves.toBe("ok");
    settleLate("too late");
    await new Promise((r) => setTimeout(r, 0));
    expect(queueStats()).toEqual({ running: 0, queued: 0 });
    expect(phases).toEqual(["queued", "generating", "cancelled"]); // no second phase from the late settle
    expect(errorEntries()).toEqual([]);
  });

  it("a pre-aborted signal: queued then cancelled, never started", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const run = vi.fn(async () => 1);
    const phases: string[] = [];
    await expect(submitJob({ label: "dead", signal: ctrl.signal, run, onPhase: (ph) => phases.push(ph) })).rejects.toSatisfy(isCancellation);
    expect(run).not.toHaveBeenCalled();
    expect(phases).toEqual(["queued", "cancelled"]);
    expect(queueStats()).toEqual({ running: 0, queued: 0 });
  });
});

describe("cancellation plumbing — the FlowPilot wire (P4.3, F2/F3)", () => {
  const jsonRes = (obj: unknown) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  /** submit accepted, the poll says "queued" forever; records the signal every fetch carried; honours an aborted signal like a real fetch */
  function mockPendingForever() {
    const seen: (AbortSignal | undefined)[] = [];
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init?.signal ?? undefined);
      if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const url = String(input);
      if (url.includes("/api/generate-and-return")) return jsonRes({ success: true, accepted: true, jobId: "job-1" });
      if (url.includes("/api/generation-job")) return jsonRes({ success: true, job: { id: "job-1", status: "queued" } });
      return new Response(new Blob(["bytes"]), { status: 200 });
    });
    vi.stubGlobal("fetch", fn);
    return { fn, seen };
  }
  const req = { prompt: "p", model: "nano-banana-pro", aspect: "9:16" as const, width: 720, height: 1280, seed: 1, priority: "normal" as const };

  afterEach(() => {
    setFlowConfig({ concurrency: 2, pollIntervalMs: 2500, baseUrl: "http://127.0.0.1:8001" });
    vi.unstubAllGlobals();
  });

  it("abort during the poll: CANCELLED promptly (not NETWORK/TIMEOUT), every fetch carried the signal, progress notes flowed, the honesty line at info, zero error entries", async () => {
    setFlowConfig({ pollIntervalMs: 5 });
    useTerminal.getState().clear();
    const { seen } = mockPendingForever();
    const ctrl = new AbortController();
    const notes: string[] = [];
    const p = flowTransport.generateImage(req, { signal: ctrl.signal, progress: (_pct, note) => notes.push(note ?? "") });
    await vi.waitFor(() => expect(notes.some((n) => n.startsWith("still queued at Google"))).toBe(true));
    const fetchesAtAbort = seen.length;
    const t0 = Date.now();
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: "CANCELLED" });
    expect(seen.length).toBe(fetchesAtAbort); // no further poll after the abort — the loop really stopped
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((s) => s === ctrl.signal)).toBe(true);
    expect(notes[0]).toBe("job accepted — waiting for Google Flow");
    expect(errorEntries()).toEqual([]);
    expect(infoLine(/may still finish it server-side/)).toBe(true);
  });

  it("a fetch that throws AbortError becomes CANCELLED — never NETWORK", async () => {
    mockPendingForever();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(flowTransport.generateImage(req, { signal: ctrl.signal })).rejects.toMatchObject({ code: "CANCELLED" });
    expect(errorEntries()).toEqual([]);
  });

  it("abort during the media download: CANCELLED, no \"still complete\" note, and the honesty line says the media exists server-side", async () => {
    setFlowConfig({ pollIntervalMs: 5 });
    useTerminal.getState().clear();
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/generate-and-return")) return jsonRes({ success: true, accepted: true, jobId: "job-2" });
      if (url.includes("/api/generation-job")) return jsonRes({ success: true, job: { jobId: "job-2", status: "complete", result: { clips: [{ clipUrl: "/media/clip.png", mediaName: "clip.png" }] } } });
      // the media download hangs until the signal aborts — like a real slow transfer
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")), { once: true }));
    });
    vi.stubGlobal("fetch", fn);
    const ctrl = new AbortController();
    const notes: string[] = [];
    const p = flowTransport.generateImage(req, { signal: ctrl.signal, progress: (_pct, note) => notes.push(note ?? "") });
    await vi.waitFor(() => expect(notes.at(-1)).toBe("downloading media…"));
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: "CANCELLED" });
    expect(notes.some((n) => n.startsWith("still complete"))).toBe(false);
    expect(errorEntries()).toEqual([]);
    expect(infoLine(/media download cancelled .* finished server-side/)).toBe(true);
  });
});

describe("runs adopted end to end — engine, cards, probes (P4.4, F4/F8/F10)", () => {
  // safeTransition swallows an illegal move into console.warn — the adoption tests must prove it never fires
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  const jsonRes = (obj: unknown) => new Response(JSON.stringify(obj), { status: 200, headers: { "Content-Type": "application/json" } });
  function mockPendingForever() {
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const url = String(input);
      if (url.includes("/api/generate-and-return")) return jsonRes({ success: true, accepted: true, jobId: "job-9" });
      if (url.includes("/api/generation-job")) return jsonRes({ success: true, job: { id: "job-9", status: "generating" } });
      return new Response(new Blob(["bytes"]), { status: 200 });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  afterEach(() => {
    setEngineMode("placeholder");
    setFlowConfig({ concurrency: 2, pollIntervalMs: 2500, baseUrl: "http://127.0.0.1:8001", testMode: true });
    vi.unstubAllGlobals();
    runRegistry.reset();
    expect(warn.mock.calls.filter((c: unknown[]) => String(c[0]).startsWith("[runs]"))).toEqual([]);
    warn.mockRestore();
  });

  it("cancel while running on the real wire: the poll aborts, the card goes cancelled (no error text), no snapshot, no error entry, the run finishes cancelled", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    useTerminal.getState().clear();
    runRegistry.reset();
    setEngineMode("flow");
    setFlowConfig({ pollIntervalMs: 5 });
    mockPendingForever();
    const finished: Record<string, unknown>[] = [];
    offs.push(eventHub.on("run.finished", (e) => finished.push(e.payload as Record<string, unknown>)));
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "castor oil", batch: 1 });
    await generateImages(genId, { ctx: { commandId: "cmd_cancel", canvasId: "c-runs" } });
    const card = canvasStore.getState().nodes.find((n) => n.type === "genImage")!;
    const pastAfterInsert = canvasStore.getState().past.length;
    await vi.waitFor(() => {
      const r = runRegistry.getRuns().active.find((x) => x.nodeId === card.id);
      expect(r?.status).toBe("running");
      expect(r?.progress?.note).toMatch(/still generating at Google/);
    });
    const active = runRegistry.getRuns().active.find((x) => x.nodeId === card.id)!;
    expect(active).toMatchObject({ kind: "gen.image", commandId: "cmd_cancel", canvasId: "c-runs", cancellable: true, stalled: false });
    expect(runRegistry.cancelByNode(card.id)?.runId).toBe(active.runId);
    await vi.waitFor(() => expect(cardStatus(card.id)?.status).toBe("cancelled"));
    expect(cardStatus(card.id)?.error).toBeUndefined();
    // the cancel itself never snapshots; the ONE extra snapshot is the settle-time rearrange every
    // finished batch takes — and it already holds the card as cancelled, so undo cannot resurrect "generating"
    await vi.waitFor(() => expect(canvasStore.getState().past.length).toBe(pastAfterInsert + 1));
    const later = canvasStore.getState().past.slice(pastAfterInsert);
    expect(later).toHaveLength(1); // the settle rearrange, and nothing else
    expect((later[0].nodes.find((n) => n.id === card.id)!.data as { status?: string }).status).toBe("cancelled");
    expect(errorEntries()).toEqual([]);
    expect(infoLine(/may still finish it server-side/)).toBe(true);
    await vi.waitFor(() => expect(finished).toHaveLength(1));
    expect(finished[0]).toMatchObject({ runId: active.runId, status: "cancelled" });
    expect(finished[0].error).toBeUndefined();
    const recent = runRegistry.getRuns().recent.find((r) => r.runId === active.runId);
    expect(recent?.status).toBe("cancelled");
    // every queue line for this job carries the run id (F10)
    const queueLines = useTerminal.getState().entries.filter((e) => e.tag === "queue" && e.ctx?.nodeId === card.id);
    expect(queueLines.length).toBeGreaterThanOrEqual(2);
    for (const l of queueLines) expect(l.ctx?.runId).toBe(active.runId);
    expect(useApp.getState().queuePending).toBe(0);
  });

  it("cancel while waiting (placeholder mode, concurrency 1): the transport is never asked, the card goes cancelled", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    useTerminal.getState().clear();
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    // two Run clicks = two jobs (2026-09-08: a x2 on ONE generator is ONE job — cancelling it cancels both cards)
    const genA = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genA, { prompt: "p", batch: 1 });
    await generateImages(genA, { ctx: { canvasId: "c-runs" } });
    const genB = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 400 });
    canvasStore.getState().updateNodeData(genB, { prompt: "q", batch: 1 });
    await generateImages(genB, { ctx: { canvasId: "c-runs" } });
    const cards = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
    expect(cards).toHaveLength(2);
    expect(runRegistry.getRuns().active.filter((r) => r.kind === "gen.image").map((r) => r.status)).toEqual(["queued", "queued"]);
    expect(runRegistry.cancelByNode(cards[1].id)).toBeDefined();
    await vi.waitFor(() => expect(cardStatus(cards[1].id)?.status).toBe("cancelled"));
    expect(cardStatus(cards[0].id)?.status).toBe("queued");
    release();
    await vi.waitFor(() => expect(cardStatus(cards[0].id)?.status).toBe("ready"));
    expect(errorEntries()).toEqual([]);
    const recent = runRegistry.getRuns().recent.filter((r) => r.kind === "gen.image");
    expect(recent.map((r) => r.status).sort()).toEqual(["cancelled", "done"]);
    expect(recent.find((r) => r.status === "cancelled")?.startedAt).toBeUndefined(); // never started
    // F10 on the placeholder path too: every queue line of this batch carries the run id
    const lines = useTerminal.getState().entries.filter((e) => e.tag === "queue" && e.ctx?.nodeId);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(l.ctx?.runId).toMatch(/^run_/);
  });

  it("the video path: cancel while waiting → a calm cancelled card, no error entry (the branch is a hand copy of the image one)", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    useTerminal.getState().clear();
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    hog();
    const genId = canvasStore.getState().addGenNode("videoGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 1 });
    await generateVideos(genId, { ctx: { canvasId: "c-runs" } });
    const card = canvasStore.getState().nodes.find((n) => n.type === "genVideo")!;
    expect(runRegistry.getRuns().active.filter((r) => r.kind === "gen.video")).toHaveLength(1);
    expect(runRegistry.cancelByNode(card.id)).toBeDefined();
    await vi.waitFor(() => expect(cardStatus(card.id)?.status).toBe("cancelled"));
    expect(cardStatus(card.id)?.error).toBeUndefined();
    expect(errorEntries()).toEqual([]);
    expect(runRegistry.getRuns().recent.find((r) => r.kind === "gen.video")?.status).toBe("cancelled");
  });

  it("a cancelled card survives reload unchanged — the stale-card rule only rewrites queued/generating", () => {
    const doc = emptyDoc("c-mig");
    doc.schemaVersion = 3; // a v3 document (the gate names it) — the stamp-to-current branch runs too
    doc.nodes = [
      { id: "g1", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "gen", batchId: "b", prompt: "", picked: false, seq: 1 } },
      { id: "g2", type: "genImage", position: { x: 0, y: 0 }, data: { status: "generating", genId: "gen", batchId: "b", prompt: "", picked: false, seq: 2 } },
    ] as CanvasDoc["nodes"];
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const byId = (id: string) => out.nodes.find((n) => n.id === id)!.data as { status: string; error?: string };
    expect(byId("g1")).toMatchObject({ status: "cancelled" });
    expect(byId("g1").error).toBeUndefined();
    expect(byId("g2").status).toBe("failed");
    expect(byId("g2").error).toContain("Interrupted");
  });

  it("every ingest probe is an ingest.probe run: not cancellable, finishes with the probe outcome; ingestStats reports the depth", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    runRegistry.reset();
    const files = [{ path: "C:/x/a.mp4", name: "a.mp4", ephemeral: false }, { path: "C:/x/b.mp4", name: "b.mp4", ephemeral: false }];
    ingestFiles(files, { x: 0, y: 0 });
    const active = runRegistry.getRuns().active.filter((r) => r.kind === "ingest.probe");
    expect(active).toHaveLength(2);
    expect(active.map((r) => r.cancellable)).toEqual([false, false]);
    expect(active.map((r) => r.label)).toEqual(["probe a.mp4", "probe b.mp4"]);
    expect(ingestStats().pending).toBe(2);
    await vi.waitFor(() => expect(runRegistry.getRuns().active.filter((r) => r.kind === "ingest.probe")).toHaveLength(0), { timeout: 5000 });
    expect(ingestStats().pending).toBe(0);
    const recent = runRegistry.getRuns().recent.filter((r) => r.kind === "ingest.probe");
    expect(recent).toHaveLength(2);
    for (const r of recent) {
      expect(r.status).toBe("failed"); // Node has no decoder (probe.ts touches `document`) → failed, with the probe error as plain data
      expect(r.nodeId).toBeTruthy();
      expect(typeof r.error?.message).toBe("string");
    }
  });
});

describe("run.cancel / run.cancelAll through the bus (P4.3c, F5)", () => {
  function testBus() {
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    return bus;
  }
  afterEach(() => {
    setFlowConfig({ concurrency: 2 });
    runRegistry.reset();
  });

  it("run.cancel {nodeId} stops a waiting card; the result names the run; a second try, both ids, or no id are refused", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    useTerminal.getState().clear();
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const bus = testBus();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 1 });
    await generateImages(genId, { ctx: { canvasId: "c-runs" } });
    const card = canvasStore.getState().nodes.find((n) => n.type === "genImage")!;
    const r = await bus.dispatch("run.cancel", { nodeId: card.id });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ cancelled: 1, runIds: [expect.stringMatching(/^run_/)] });
    await vi.waitFor(() => expect(cardStatus(card.id)?.status).toBe("cancelled"));
    const again = await bus.dispatch("run.cancel", { nodeId: card.id }); // the ✕ clicked as the job settled: a no-op, not an error
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.value).toEqual({ cancelled: 0, runIds: [] });
    const both = await bus.dispatch("run.cancel", { nodeId: "a", runId: "b" });
    if (!both.ok) expect(both.error.code).toBe("BAD_PARAMS");
    expect(both.ok).toBe(false);
    const none = await bus.dispatch("run.cancel", {});
    expect(none.ok).toBe(false);
    const unknown = await bus.dispatch("run.cancel", { runId: "run_nope" });
    if (!unknown.ok) expect(unknown.error.code).toBe("NOT_FOUND");
    release();
    expect(errorEntries()).toEqual([]);
  });

  it("run.cancel { nodeId } on the SECOND card of a x2 batch cancels the ONE job the batch is (both cards go cancelled)", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const bus = testBus();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 2 });
    await generateImages(genId, { ctx: { canvasId: "c-runs" } });
    const cards = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
    expect(cards).toHaveLength(2);
    expect(runRegistry.getRuns().active.filter((r) => r.kind === "gen.image")).toHaveLength(1);
    const r = await bus.dispatch("run.cancel", { nodeId: cards[1].id });
    expect(r.ok && (r.value as { cancelled: number }).cancelled).toBe(1);
    await vi.waitFor(() => expect(cards.map((c) => cardStatus(c.id)?.status)).toEqual(["cancelled", "cancelled"]));
    release();
  });

  it("run.cancelAll stops every cancellable run and lists their ids", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const bus = testBus();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 3 });
    await generateImages(genId, { ctx: { canvasId: "c-runs" } });
    const pastAfterInsert = canvasStore.getState().past.length;
    const r = await bus.dispatch("run.cancelAll", {});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect((r.value as { cancelled: number; runIds: string[] }).cancelled).toBe(1); // a x3 is ONE job (2026-09-08)
      expect((r.value as { runIds: string[] }).runIds).toHaveLength(1);
    }
    const cards = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
    await vi.waitFor(() => expect(cards.map((c) => cardStatus(c.id)?.status)).toEqual(["cancelled", "cancelled", "cancelled"]));
    expect(runRegistry.getRuns().active.filter((x) => x.kind === "gen.image")).toEqual([]);
    release();
    // undo never resurrects a status: step 1 = the settle-time rearrange (positions only, cards stay
    // cancelled), step 2 = the batch insert itself (the cards vanish)
    await vi.waitFor(() => expect(canvasStore.getState().past.length).toBe(pastAfterInsert + 1));
    await bus.dispatch("canvas.undo", {});
    const stillThere = canvasStore.getState().nodes.filter((n) => n.type === "genImage");
    expect(stillThere).toHaveLength(3);
    expect(stillThere.every((n) => (n.data as { status?: string }).status === "cancelled")).toBe(true);
    await bus.dispatch("canvas.undo", {});
    expect(canvasStore.getState().nodes.filter((n) => n.type === "genImage")).toHaveLength(0);
  });
});

describe("engine.modeChanged (F7)", () => {
  afterEach(() => setEngineMode("placeholder"));
  it("setEngineMode announces the new mode once; the same mode is silent", async () => {
    const seen: string[] = [];
    offs.push(eventHub.on("engine.modeChanged", (e) => seen.push((e.payload as { mode: string }).mode)));
    setEngineMode("flow");
    expect(kernel.getSnapshot().engineMode).toBe("flow"); // the snapshot provider is live, not a cached default
    setEngineMode("flow");
    setEngineMode("placeholder");
    await Promise.resolve();
    expect(seen).toEqual(["flow", "placeholder"]);
  });
});

describe("KernelApi + system.snapshot (P4.2, F9)", () => {
  afterEach(() => {
    setFlowConfig({ concurrency: 2 });
    runRegistry.reset();
  });

  it("the snapshot is plain, serializable data with the active runs, queue pressure and the open graph", async () => {
    canvasStore.getState().loadDoc(emptyDoc());
    runRegistry.reset();
    setFlowConfig({ concurrency: 1 });
    const release = hog();
    const genId = canvasStore.getState().addGenNode("imageGen", { x: 0, y: 0 });
    canvasStore.getState().updateNodeData(genId, { prompt: "p", batch: 1 });
    await generateImages(genId, { ctx: { canvasId: "c-runs" } });
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    const r = await bus.dispatch("system.snapshot", {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const snap = r.value as { project: { id: string | null }; runs: { kind: string; status: string; cancellable: boolean }[]; queue: { running: number; queued: number }; canvas: { nodes: unknown[] } | null; engineMode: string; testMode: boolean; pending: number; ingest: { pending: number }; schemaVersion: number; when: number };
    expect(() => assertPayloadSerializable(snap)).not.toThrow();
    expect(snap.queue).toEqual({ running: 1, queued: 1 });
    expect(snap.runs.map((x) => [x.kind, x.status, x.cancellable])).toEqual([["gen.image", "queued", true]]);
    expect(snap.canvas?.nodes.length).toBe(2);
    expect(snap.engineMode).toBe("placeholder");
    expect(snap.pending).toBe(1);
    expect(snap.ingest).toEqual({ pending: 0 });
    expect(snap.schemaVersion).toBe(SCHEMA_VERSION);
    expect(snap.project).toEqual({ id: null }); // no project is entered in this suite
    expect(snap.testMode).toBe(true);
    expect(typeof snap.when).toBe("number");
    // the same object the gateway will hold
    expect(kernel.getSnapshot().runs).toHaveLength(1);
    expect(kernel.cancelRun(snap.runs.length ? kernel.getRuns().active[0].runId : "")).toBe(true);
    release();
    await vi.waitFor(() => expect(kernel.getRuns().active).toHaveLength(0));
    expect(kernel.getSnapshot().canvas).not.toBeNull();
    canvasStore.getState().reset();
    expect(kernel.getSnapshot().canvas).toBeNull();
  });
});

describe("the Processes tab id (P4.6)", () => {
  it("view.set accepts processes and system.status reports it", async () => {
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    if (!getTab("processes")) registerTab({ id: "processes", title: "Processes", scope: "global", component: null, pluginId: "core" }); // Phase 7: tabs are contributions
    const r = await bus.dispatch("view.set", { view: "processes" });
    expect(r.ok).toBe(true);
    expect(useApp.getState().view).toBe("processes");
    const st = await bus.dispatch("system.status", {});
    expect(st.ok).toBe(true);
    if (st.ok) expect((st.value as { view: string }).view).toBe("processes");
    await bus.dispatch("view.set", { view: "canvas" });
    const bad = await bus.dispatch("view.set", { view: "task-manager" });
    expect(bad.ok).toBe(false);
  });
});
