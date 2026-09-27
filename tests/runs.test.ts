import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry, RECENT_LIMIT } from "../src/kernel/runs/runRegistry";
import { nodeRunView, ORPHAN_ERROR } from "../src/kernel/runs/nodeView";
import { LEGAL_TRANSITIONS, RUN_STATUSES, type RunStatus } from "../src/kernel/protocol/status";
import { queueStats, submitJob } from "../src/plugins/gen-kit/jobQueue";
import { setFlowConfig } from "../src/plugins/google-flow-nodes/config";
import { flowTransport } from "../src/plugins/google-flow-nodes/client";
import { isCancellation } from "../src/plugins/gen-kit/transport";
import { useTerminal, termLog } from "../src/plugins/terminal/store";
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
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";

function emptyDoc(id = "c-runs"): CanvasDoc {
  return { schemaVersion: SCHEMA_VERSION, id, name: "runs", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
}
/** a card's status as its pill reads it (the node status standard): its live run, else its recorded lastRun — never a node-data word */
const cardStatus = (id: string): { status: string; error?: string } | undefined => {
  const run = runRegistry.activeForNode(id);
  if (run) return { status: run.status };
  const lr = (canvasStore.getState().nodes.find((n) => n.id === id)?.data as { lastRun?: { status: string; error?: string } } | undefined)?.lastRun;
  return lr ? { status: lr.status, ...(lr.error ? { error: lr.error } : {}) } : undefined;
};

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
  armNodeOutcomeSink(); // cards settle through the one terminal writer (initApp arms its sink in the app)
});
afterEach(async () => {
  for (const r of releasers.splice(0)) r();
  for (const off of offs.splice(0)) off();
  await new Promise((r) => setTimeout(r, 0)); // released hogs settle before the next leak check
  eventHub.flushThrottled();
  configureNodeOutcomeSink(null);
});


const errorEntries = () => termLog.entries().filter((e) => e.level === "error");
const infoLine = (re: RegExp) => termLog.entries().some((e) => e.level === "info" && re.test(e.text));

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
    const run = reg.createRun({ kind: "gen.video", label: "v", nodeId: "n2", canvasId: "c1" });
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
    const a = reg.createRun({ kind: "gen.image", label: "a", nodeId: "nA", canvasId: "c1" });
    const b = reg.createRun({ kind: "gen.image", label: "b", nodeIds: ["nB1", "nB2"], canvasId: "c1" }); // a x2 batch: one run, two cards
    const probe = reg.createRun({ kind: "ingest.probe", label: "clip.mp4", nodeId: "nP", canvasId: "c1" });
    const cancelA = vi.fn();
    const cancelB = vi.fn();
    reg.attachCancel(a.runId, cancelA);
    reg.attachCancel(b.runId, cancelB);
    expect(reg.getRuns().active.map((r) => r.cancellable)).toEqual([true, true, false]);
    expect(reg.cancelByNode("nB2")?.runId).toBe(b.runId); // the second card reaches the batch's one run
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

describe("the node status standard S1 — one active run per node, per-node views, lanes", () => {
  it("a run on a card needs its canvas (BAD_PARAMS); a bare nodeId IS the run's one node; nodeIds [] drives no card", () => {
    const { reg } = makeRegistry();
    expect(() => reg.createRun({ kind: "t.x", label: "x", nodeId: "n1" })).toThrowError(expect.objectContaining({ code: "BAD_PARAMS" }));
    expect(() => reg.createRun({ kind: "t.x", label: "x", nodeIds: ["n1", "n2"] })).toThrowError(expect.objectContaining({ code: "BAD_PARAMS" }));
    expect(reg.getRuns().active).toEqual([]); // a refused run leaves nothing behind
    const one = reg.createRun({ kind: "t.x", label: "x", nodeId: "n1", canvasId: "c1" });
    expect(one).toMatchObject({ nodeId: "n1", nodeIds: ["n1"], canvasId: "c1", settles: true, status: "queued" });
    const batch = reg.createRun({ kind: "gen.image", label: "b", nodeIds: ["b1", "b2", "b2"], canvasId: "c1", lane: "gen", verb: "Generating" });
    expect(batch).toMatchObject({ nodeId: "b1", nodeIds: ["b1", "b2"], lane: "gen", verb: "Generating", settles: true }); // primary = nodeIds[0], duplicates folded
    const free = reg.createRun({ kind: "t.x", label: "free", nodeId: "n1", nodeIds: [] }); // about n1, drives nobody's status: no canvas needed, no BUSY
    expect(free).toMatchObject({ nodeId: "n1", nodeIds: [], settles: false });
    expect(reg.activeForNode("n1")?.runId).toBe(one.runId);
  });

  it("BUSY when a second run names a card that already has an active run; a different card is fine; the card is free again after the finish", () => {
    const { reg } = makeRegistry();
    const a = reg.createRun({ kind: "py.transcribe", label: "a", nodeId: "t1", canvasId: "c1" });
    let err: unknown;
    try {
      reg.createRun({ kind: "py.transcribe", label: "again", nodeIds: ["t2", "t1"], canvasId: "c1" });
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: "BUSY", message: "This card is already working." });
    expect((err as { detail: string }).detail).toContain(a.runId);
    expect((err as { detail: string }).detail).toContain("run.cancel");
    expect(reg.activeForNode("t2")).toBeUndefined(); // the refused run claimed nothing
    expect(() => reg.createRun({ kind: "py.transcribe", label: "b", nodeId: "t2", canvasId: "c1" })).not.toThrow();
    reg.transition(a.runId, "failed", new Error("x"));
    expect(() => reg.createRun({ kind: "py.transcribe", label: "retry", nodeId: "t1", canvasId: "c1" })).not.toThrow();
  });

  it("cancelByNode on card 3 cancels a x4 batch — the ONE run every card names", () => {
    const { reg } = makeRegistry();
    const cards = ["g1", "g2", "g3", "g4"];
    const run = reg.createRun({ kind: "gen.image", label: "x4", nodeIds: cards, canvasId: "c1", lane: "gen" });
    const cancel = vi.fn(() => reg.transition(run.runId, "cancelled"));
    reg.attachCancel(run.runId, cancel);
    expect(reg.cancelByNode("g3")?.runId).toBe(run.runId);
    expect(cancel).toHaveBeenCalledTimes(1);
    for (const c of cards) expect(reg.activeForNode(c)).toBeUndefined();
    expect(reg.cancelByNode("g4")).toBeUndefined(); // finished: nothing left to cancel
  });

  it("runs are queued by default; started() moves queued → running once and is a no-op after (running, finished, unknown)", () => {
    const { reg, clock } = makeRegistry();
    const r = reg.createRun({ kind: "t.x", label: "x", nodeId: "n1", canvasId: "c1" });
    expect(reg.getRun(r.runId)?.status).toBe("queued");
    clock.tick(40);
    reg.started(r.runId);
    expect(reg.getRun(r.runId)).toMatchObject({ status: "running", startedAt: 1_040 });
    clock.tick(10);
    reg.started(r.runId); // a second "started" line: ignored
    expect(reg.getRun(r.runId)?.startedAt).toBe(1_040);
    reg.transition(r.runId, "done");
    expect(() => reg.started(r.runId)).not.toThrow();
    expect(() => reg.started("run_ghost")).not.toThrow();
    expect(reg.getRun(r.runId)?.status).toBe("done");
  });

  it("activeForNode returns the SAME frozen object across reads until that node's run changes", () => {
    const { reg } = makeRegistry();
    const r = reg.createRun({ kind: "t.x", label: "x", nodeIds: ["n1", "n2"], canvasId: "c1" });
    const other = reg.createRun({ kind: "t.x", label: "y", nodeId: "m1", canvasId: "c1" });
    const v1 = reg.activeForNode("n1")!;
    expect(reg.activeForNode("n1")).toBe(v1);
    expect(Object.isFrozen(v1)).toBe(true);
    expect(v1).toMatchObject({ runId: r.runId, status: "queued", nodeIds: ["n1", "n2"], cancellable: false, stalled: false });
    const m1 = reg.activeForNode("m1");
    reg.started(r.runId);
    const v2 = reg.activeForNode("n1")!;
    expect(v2).not.toBe(v1);
    expect(v2.status).toBe("running");
    expect(reg.activeForNode("n1")).toBe(v2);
    expect(reg.activeForNode("m1")).toBe(m1); // another node's view is untouched
    reg.progress(r.runId, 10.2, "a");
    const v3 = reg.activeForNode("n1")!;
    expect(v3).not.toBe(v2);
    expect(v3.progress).toEqual({ pct: 10.2, note: "a" });
    reg.progress(r.runId, 10.4, "a"); // same rounded percent, same note: the view stays
    expect(reg.activeForNode("n1")).toBe(v3);
    reg.attachCancel(r.runId, () => undefined);
    expect(reg.activeForNode("n1")).not.toBe(v3);
    expect(reg.activeForNode("n1")?.cancellable).toBe(true);
    reg.transition(r.runId, "done");
    expect(reg.activeForNode("n1")).toBeUndefined();
    expect(reg.activeForNode("n2")).toBeUndefined();
    expect(reg.activeForNode("nobody")).toBeUndefined();
    reg.transition(other.runId, "cancelled");
  });

  it("subscribeNode fires on create / running / a progress that shows / terminal — never on an unchanged rounded percent and note, never for another node", () => {
    const { reg } = makeRegistry();
    const heard: string[] = [];
    const offA = reg.subscribeNode("a", () => heard.push(`a:${reg.activeForNode("a")?.status ?? "none"}`));
    const offB = reg.subscribeNode("b", () => heard.push("b"));
    const batches: string[][] = [];
    const offAll = reg.subscribeNodes((ids) => batches.push([...ids]));
    const r = reg.createRun({ kind: "t.x", label: "x", nodeId: "a", canvasId: "c1" });
    reg.started(r.runId);
    reg.progress(r.runId, 42.2, "reading");
    reg.progress(r.runId, 42.4, "reading"); // rounds to 42, same note → silent
    reg.progress(r.runId, 42.6, "reading"); // 43 → heard
    reg.progress(r.runId, 42.6, "writing"); // a new note → heard
    reg.progress(r.runId, 42.6, "writing"); // nothing new → silent
    reg.setUnresponsive(r.runId, true);
    reg.setUnresponsive(r.runId, true); // no flip → silent
    reg.transition(r.runId, "done");
    expect(heard).toEqual(["a:queued", "a:running", "a:running", "a:running", "a:running", "a:running", "a:none"]);
    expect(batches).toEqual([["a"], ["a"], ["a"], ["a"], ["a"], ["a"], ["a"]]);
    offA();
    offB();
    offAll();
    const r2 = reg.createRun({ kind: "t.x", label: "x2", nodeId: "a", canvasId: "c1" });
    reg.transition(r2.runId, "cancelled");
    expect(heard).toHaveLength(7); // unsubscribed
  });

  it("ahead is the number of earlier active runs in the same lane (queued runs only); a finish moves the followers' views", () => {
    const { reg } = makeRegistry();
    const w1 = reg.createRun({ kind: "py.transcribe", label: "1", nodeId: "t1", canvasId: "c1", lane: "worker:python-worker" });
    const g1 = reg.createRun({ kind: "gen.image", label: "g", nodeId: "g1", canvasId: "c1", lane: "gen" });
    const w2 = reg.createRun({ kind: "py.transcribe", label: "2", nodeId: "t2", canvasId: "c1", lane: "worker:python-worker" });
    const w3 = reg.createRun({ kind: "py.transcribe", label: "3", nodeId: "t3", canvasId: "c1", lane: "worker:python-worker" });
    const free = reg.createRun({ kind: "t.x", label: "no lane", nodeId: "f1", canvasId: "c1" });
    expect(reg.activeForNode("t1")?.ahead).toBe(0);
    expect(reg.activeForNode("t2")?.ahead).toBe(1);
    expect(reg.activeForNode("t3")?.ahead).toBe(2);
    expect(reg.activeForNode("g1")?.ahead).toBe(0); // another lane does not count
    expect(reg.activeForNode("f1")?.ahead).toBeUndefined(); // no lane, no position
    expect(reg.getRuns().active.find((r) => r.runId === w3.runId)?.ahead).toBe(2); // getRuns carries it too
    reg.started(w1.runId);
    expect(reg.activeForNode("t1")?.ahead).toBeUndefined(); // running: no queue position
    expect(reg.activeForNode("t2")?.ahead).toBe(1); // the running one is still ahead of it
    const t2Before = reg.activeForNode("t2");
    const g1Before = reg.activeForNode("g1");
    const heard: string[] = [];
    reg.subscribeNode("t3", () => heard.push("t3"));
    reg.subscribeNode("g1", () => heard.push("g1"));
    reg.transition(w1.runId, "done");
    expect(reg.activeForNode("t2")).not.toBe(t2Before);
    expect(reg.activeForNode("t2")?.ahead).toBe(0);
    expect(reg.activeForNode("t3")?.ahead).toBe(1);
    expect(heard).toEqual(["t3"]); // the other lane heard nothing
    expect(reg.activeForNode("g1")).toBe(g1Before);
    for (const r of [g1, w2, w3, free]) reg.transition(r.runId, "cancelled");
  });

  it("refreshStale recomputes the per-node stalled flag and notifies only the nodes whose flag flipped; a beat clears it", () => {
    const { reg, clock } = makeRegistry();
    const slow = reg.createRun({ kind: "t.x", label: "slow", nodeId: "s1", canvasId: "c1" });
    const busy = reg.createRun({ kind: "t.x", label: "busy", nodeId: "b1", canvasId: "c1" });
    const waiting = reg.createRun({ kind: "t.x", label: "waiting", nodeId: "w1", canvasId: "c1" });
    reg.started(slow.runId);
    reg.started(busy.runId);
    const heard: string[] = [];
    for (const id of ["s1", "b1", "w1"]) reg.subscribeNode(id, () => heard.push(id));
    clock.tick(100_000);
    reg.progress(busy.runId, 50, "working");
    heard.length = 0;
    clock.tick(30_000); // slow: 130 s without a beat; busy: 30 s; waiting is queued (never stalls)
    reg.refreshStale();
    expect(heard).toEqual(["s1"]);
    expect(reg.activeForNode("s1")?.stalled).toBe(true);
    expect(reg.activeForNode("b1")?.stalled).toBe(false);
    expect(reg.activeForNode("w1")?.stalled).toBe(false);
    heard.length = 0;
    reg.refreshStale(); // nothing flipped
    expect(heard).toEqual([]);
    reg.progress(slow.runId, undefined, "alive"); // a beat clears it at once
    expect(reg.activeForNode("s1")?.stalled).toBe(false);
    expect(heard).toEqual(["s1"]);
    for (const r of [slow, busy, waiting]) reg.transition(r.runId, "cancelled");
  });

  it("node.statusChanged per card for queued and running (recorded:false, ctx canvasId/nodeId/runId); the terminal move only when the run does not settle", async () => {
    const { hub, reg } = makeRegistry();
    const seen: { payload: Record<string, unknown>; ctx?: Record<string, unknown> }[] = [];
    hub.on("node.statusChanged", (e) => seen.push({ payload: e.payload as Record<string, unknown>, ctx: e.ctx as Record<string, unknown> | undefined }));
    const settling = reg.createRun({ kind: "gen.image", label: "x2", nodeIds: ["g1", "g2"], canvasId: "c1" });
    reg.started(settling.runId);
    reg.transition(settling.runId, "done");
    await Promise.resolve();
    expect(seen.map((e) => [e.payload.nodeId, e.payload.status])).toEqual([["g1", "queued"], ["g2", "queued"], ["g1", "running"], ["g2", "running"]]);
    expect(seen[0]).toEqual({ payload: { nodeId: "g1", status: "queued", runId: settling.runId, recorded: false }, ctx: { runId: settling.runId, nodeId: "g1", canvasId: "c1" } });
    expect(seen[1].ctx?.nodeId).toBe("g2"); // the ctx names THIS card, not the primary
    seen.length = 0;
    const toast = reg.createRun({ kind: "flow.upload", label: "up", nodeId: "a1", canvasId: "c1", settles: false });
    reg.started(toast.runId);
    reg.transition(toast.runId, "failed", new Error("no"));
    await Promise.resolve();
    expect(seen.map((e) => [e.payload.status, e.payload.recorded])).toEqual([["queued", false], ["running", false], ["failed", false]]);
    seen.length = 0;
    reg.createRun({ kind: "t.x", label: "no cards", canvasId: "c1" });
    await Promise.resolve();
    expect(seen).toEqual([]); // a run about no card announces nothing per node
  });

  it("reset notifies the nodes that showed a live run and forgets every view", () => {
    const { reg } = makeRegistry();
    reg.createRun({ kind: "t.x", label: "x", nodeId: "n1", canvasId: "c1" });
    const heard: string[] = [];
    reg.subscribeNode("n1", () => heard.push(String(reg.activeForNode("n1")?.status)));
    reg.reset();
    expect(heard).toEqual(["undefined"]);
    expect(reg.activeForNode("n1")).toBeUndefined();
    expect(() => reg.createRun({ kind: "t.x", label: "again", nodeId: "n1", canvasId: "c1" })).not.toThrow(); // no ghost BUSY
  });
});

describe("nodeRunView — one node's status from its active run and its lastRun (pure)", () => {
  it("a live run wins: status, verb, progress, ahead and the flags come from the run", () => {
    const { reg } = makeRegistry();
    const r = reg.createRun({ kind: "py.transcribe", label: "t", nodeId: "t1", canvasId: "c1", lane: "worker:python-worker", verb: "Transcribing" });
    reg.attachCancel(r.runId, () => undefined);
    const queued = nodeRunView("t1", reg.activeForNode("t1"), { status: "done", at: 1 }, { hasMedia: false });
    expect(queued).toEqual({ nodeId: "t1", status: "queued", live: true, runId: r.runId, kind: "py.transcribe", verb: "Transcribing", ahead: 0, stalled: false, unresponsive: false, cancellable: true });
    reg.started(r.runId);
    reg.progress(r.runId, 42, "segment 3");
    reg.setUnresponsive(r.runId, true);
    const running = nodeRunView("t1", reg.activeForNode("t1"), undefined, { hasMedia: false, orphan: "interrupted" });
    expect(running).toMatchObject({ status: "running", live: true, progress: { pct: 42, note: "segment 3" }, unresponsive: true, cancellable: true });
    expect(running.ahead).toBeUndefined();
    expect(running.orphaned).toBeUndefined(); // the orphan rule never beats a live run
  });

  it("no run: the lastRun is the terminal view; a malformed one reads unknown (I20), never a throw", () => {
    expect(nodeRunView("n", undefined, { status: "failed", at: 7, runId: "run_1", kind: "gen.video", error: "No answer.", code: "NETWORK" }, { hasMedia: true })).toEqual({
      nodeId: "n",
      status: "failed",
      live: false,
      stalled: false,
      unresponsive: false,
      cancellable: false,
      runId: "run_1",
      kind: "gen.video",
      error: "No answer.",
      code: "NETWORK",
      at: 7,
    });
    expect(nodeRunView("n", undefined, { status: "done", at: 3, note: "812 words · en" }, { hasMedia: false })).toMatchObject({ status: "done", note: "812 words · en", at: 3 });
    for (const bad of [{ status: "generating", at: 1 }, { status: "done" }, "ready", 5, { status: "done", at: 1, extra: true }]) {
      expect(nodeRunView("n", undefined, bad, { hasMedia: true })).toEqual({ nodeId: "n", status: "unknown", live: false, stalled: false, unresponsive: false, cancellable: false });
    }
  });

  it("no run, no lastRun: the orphan rule reads interrupted only for a card without media; everything else is idle", () => {
    expect(nodeRunView("g", undefined, undefined, { hasMedia: false, orphan: "interrupted" })).toEqual({
      nodeId: "g",
      status: "interrupted",
      live: false,
      stalled: false,
      unresponsive: false,
      cancellable: false,
      error: ORPHAN_ERROR,
      orphaned: true,
    });
    expect(nodeRunView("g", undefined, null, { hasMedia: true, orphan: "interrupted" }).status).toBe("idle");
    expect(nodeRunView("g", undefined, undefined, { hasMedia: false }).status).toBe("idle");
  });

  it("a FINISHED run view (the Processes tab's recent rows) reads as its terminal status, not live", () => {
    const { reg } = makeRegistry();
    const r = reg.createRun({ kind: "t.x", label: "x", nodeId: "n", canvasId: "c1" });
    reg.transition(r.runId, "failed", new Error("boom"));
    const v = nodeRunView("n", reg.getRun(r.runId), undefined, { hasMedia: true });
    expect(v).toMatchObject({ status: "failed", live: false, cancellable: false, error: "boom", code: "INTERNAL" });
    expect(typeof v.at).toBe("number");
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
    // the cancel itself never snapshots, and since 2026-09-17 a finished batch takes no settle-time layout step either
    await new Promise((r) => setTimeout(r, 20));
    expect(canvasStore.getState().past.length).toBe(pastAfterInsert);
    expect(errorEntries()).toEqual([]);
    expect(infoLine(/may still finish it server-side/)).toBe(true);
    await vi.waitFor(() => expect(finished).toHaveLength(1));
    expect(finished[0]).toMatchObject({ runId: active.runId, status: "cancelled" });
    expect(finished[0].error).toBeUndefined();
    const recent = runRegistry.getRuns().recent.find((r) => r.runId === active.runId);
    expect(recent?.status).toBe("cancelled");
    // every queue line for this job carries the run id (F10)
    const queueLines = termLog.entries().filter((e) => e.tag === "queue" && e.ctx?.nodeId === card.id);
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
    await vi.waitFor(() => expect(cardStatus(cards[0].id)?.status).toBe("done"));
    expect(errorEntries()).toEqual([]);
    const recent = runRegistry.getRuns().recent.filter((r) => r.kind === "gen.image");
    expect(recent.map((r) => r.status).sort()).toEqual(["cancelled", "done"]);
    expect(recent.find((r) => r.status === "cancelled")?.startedAt).toBeUndefined(); // never started
    // F10 on the placeholder path too: every queue line of this batch carries the run id
    const lines = termLog.entries().filter((e) => e.tag === "queue" && e.ctx?.nodeId);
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

  it("a cancelled card survives reload as a cancelled lastRun; a generating one a closed app left loads interrupted (the v13 rewrite)", () => {
    const doc = emptyDoc("c-mig");
    doc.schemaVersion = 3; // a v3 document (the gate names it) — the stamp-to-current branch runs too
    doc.nodes = [
      { id: "g1", type: "genImage", position: { x: 0, y: 0 }, data: { status: "cancelled", genId: "gen", batchId: "b", prompt: "", picked: false, seq: 1 } },
      { id: "g2", type: "genImage", position: { x: 0, y: 0 }, data: { status: "generating", genId: "gen", batchId: "b", prompt: "", picked: false, seq: 2 } },
    ] as CanvasDoc["nodes"];
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const byId = (id: string) => out.nodes.find((n) => n.id === id)!.data as { status?: string; error?: string; lastRun?: { status: string; error?: string } };
    expect(byId("g1").lastRun).toMatchObject({ status: "cancelled" });
    expect(byId("g1").error).toBeUndefined();
    expect(byId("g2").lastRun).toMatchObject({ status: "interrupted", error: "The app closed before this finished." });
    for (const id of ["g1", "g2"]) expect(byId(id), id).not.toHaveProperty("status");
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
    // undo never resurrects a status: the one step is the batch insert itself (the cards vanish) — no settle-time layout step since 2026-09-17
    await new Promise((r) => setTimeout(r, 20));
    expect(canvasStore.getState().past.length).toBe(pastAfterInsert);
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
