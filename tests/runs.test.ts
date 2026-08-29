import { describe, expect, it, vi } from "vitest";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry, RECENT_LIMIT } from "../src/kernel/runs/runRegistry";
import { LEGAL_TRANSITIONS, RUN_STATUSES, type RunStatus } from "../src/kernel/protocol/status";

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
      { name: "run.created", payload: { runId: run.runId, kind: "gen.image", label: "image x", nodeId: "n1", canvasId: "c1" }, ctx: { runId: run.runId, nodeId: "n1", canvasId: "c1", commandId: "cmd_1" } },
    ]);
    expect(reg.getRuns().active.map((r) => r.runId)).toEqual([run.runId]);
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
        if (legal) expect(attempt).not.toThrow();
        else expect(attempt).toThrowError(expect.objectContaining({ code: "BAD_TRANSITION" }));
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
      reg.progress(run.runId, 20, "still queued at Google, 5 s");
      expect(reg.getRuns().active[0].progress).toEqual({ pct: 20, note: "still queued at Google, 5 s" });
      reg.transition(run.runId, "done");
      vi.useRealTimers();
      await Promise.resolve();
      const names = events.map((e) => e.name);
      // created, statusChanged(running), progress (flushed), statusChanged(done), finished
      expect(names).toEqual(["run.created", "run.statusChanged", "run.progress", "run.statusChanged", "run.finished"]);
      expect(events[2].payload).toEqual({ runId: run.runId, pct: 20, note: "still queued at Google, 5 s" });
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
