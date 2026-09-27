/**
 * The node status standard, S4 — the ONE presentation every surface reads
 * (src/canvas/status/presentation.ts), the per-node read (useNodeStatus's
 * pure resolution) and its legacy read adapter:
 *   - every NodeStatus (+ "unknown") x the flags x both modes yields a
 *     presentation, and none of it throws (I20);
 *   - a malformed lastRun reads "unknown";
 *   - "problems" hides idle and done, "always" shows everything;
 *   - showCancel only when live && cancellable, blocksRun === live;
 *   - runStatusPresentation (Processes) agrees with the node table;
 *   - the legacy adapter maps the old words through the S8 migration table,
 *     a stale live word reads Interrupted, a stamped one yields to its run.
 */
import { describe, expect, it } from "vitest";
import { NODE_STATUSES, RUN_STATUSES, type NodeStatus } from "../src/kernel/protocol/status";
import { nodeRunView, ORPHAN_ERROR, type NodeRunView } from "../src/kernel/runs/nodeView";
import { createRunRegistry, type RunView } from "../src/kernel/runs/runRegistry";
import { nodeStatusPresentation, runStatusPresentation, STALLED_DETAIL, type StatusMode } from "../src/canvas/status/presentation";
import { readLegacyStatus, resolveNodeStatus } from "../src/canvas/status/useNodeStatus";
import { createEventHub } from "../src/kernel/events/hub";

const MODES: StatusMode[] = ["problems", "always"];
const TONES = new Set(["neutral", "busy", "ok", "warn", "danger", "muted"]);
const GLYPHS = new Set(["clock", "progress", "check", "alert", "ban", "plug", "stall", null]);

const viewOf = (status: NodeStatus | "unknown", o: Partial<NodeRunView> = {}): NodeRunView => ({
  nodeId: "n",
  status,
  live: status === "queued" || status === "running",
  stalled: false,
  unresponsive: false,
  cancellable: false,
  ...o,
});

describe("nodeStatusPresentation — exhaustive over NODE_STATUSES + unknown", () => {
  it("every status x every flag x both modes gives a well-formed presentation", () => {
    const statuses: (NodeStatus | "unknown")[] = [...NODE_STATUSES, "unknown"];
    const flags: Partial<NodeRunView>[] = [
      {},
      { stalled: true },
      { unresponsive: true },
      { cancellable: true },
      { progress: { pct: 42.4, note: "half" } },
      { ahead: 2 },
      { error: "boom", note: "812 words · en" },
      { orphaned: true },
    ];
    let n = 0;
    for (const status of statuses) {
      for (const f of flags) {
        for (const mode of MODES) {
          const v = viewOf(status, f);
          const p = nodeStatusPresentation(v, mode);
          expect(typeof p.label).toBe("string");
          expect(p.label.length).toBeGreaterThan(0);
          expect(TONES.has(p.tone)).toBe(true);
          expect(GLYPHS.has(p.glyph)).toBe(true);
          expect(p.showCancel).toBe(v.live && v.cancellable);
          expect(p.blocksRun).toBe(v.live);
          if (p.progressPct !== undefined) expect(p.progressPct).toBeGreaterThanOrEqual(0);
          n++;
        }
      }
    }
    expect(n).toBe((NODE_STATUSES.length + 1) * flags.length * 2);
  });

  it("the table: labels, tones and glyphs per state", () => {
    const a = (v: NodeRunView) => nodeStatusPresentation(v, "always");
    expect(a(viewOf("idle"))).toMatchObject({ label: "Idle", tone: "neutral", glyph: null });
    expect(a(viewOf("queued"))).toMatchObject({ label: "Queued", tone: "muted", glyph: "clock" });
    expect(a(viewOf("queued", { ahead: 2 }))).toMatchObject({ label: "Queued · 2 ahead" });
    expect(a(viewOf("running"))).toMatchObject({ label: "Running", tone: "busy", glyph: "progress" });
    expect(a(viewOf("running", { verb: "Transcribing", progress: { pct: 41.6, note: "vocals" } }))).toMatchObject({ label: "Transcribing 42%", progressPct: 42, detail: "vocals" });
    expect(a(viewOf("running", { progress: { pct: 180 } })).progressPct).toBe(100);
    expect(a(viewOf("running", { stalled: true }))).toMatchObject({ label: "Stalled", tone: "warn", glyph: "stall", detail: STALLED_DETAIL });
    expect(a(viewOf("running", { stalled: true, unresponsive: true }))).toMatchObject({ label: "Not responding", tone: "warn" }); // the worker's verdict first
    expect(a(viewOf("done"))).toMatchObject({ label: "Done", tone: "ok", glyph: "check" });
    expect(a(viewOf("done", { note: "812 words · en" })).label).toBe("Done · 812 words · en");
    expect(a(viewOf("failed", { error: "quota" }))).toMatchObject({ label: "Failed", tone: "danger", glyph: "alert", detail: "quota" });
    expect(a(viewOf("cancelled"))).toMatchObject({ label: "Cancelled", tone: "muted", glyph: "ban" });
    expect(a(viewOf("interrupted", { error: ORPHAN_ERROR }))).toMatchObject({ label: "Interrupted", tone: "warn", glyph: "plug", detail: ORPHAN_ERROR });
    expect(a(viewOf("unknown"))).toMatchObject({ label: "Unknown state", tone: "muted", glyph: null });
    // a finished run's flags never speak (nodeRunView clears them, and the presentation checks live too)
    expect(a(viewOf("done", { stalled: true, unresponsive: true })).label).toBe("Done");
  });

  it("'problems' hides idle and done, shows every other state; 'always' shows everything", () => {
    for (const status of [...NODE_STATUSES, "unknown"] as const) {
      const hidden = status === "idle" || status === "done";
      expect(nodeStatusPresentation(viewOf(status), "problems").show, status).toBe(!hidden);
      expect(nodeStatusPresentation(viewOf(status), "always").show, status).toBe(true);
    }
  });

  it("a malformed lastRun reads 'unknown' and never throws (I20)", () => {
    for (const bad of [{ status: "exploded", at: 1 }, { status: "done" }, "done", 42, [], { status: "done", at: 1, extra: true }]) {
      const v = nodeRunView("n", undefined, bad, { hasMedia: true });
      expect(v.status).toBe("unknown");
      expect(() => nodeStatusPresentation(v, "problems")).not.toThrow();
      expect(nodeStatusPresentation(v, "problems")).toMatchObject({ show: true, label: "Unknown state" });
    }
  });
});

describe("runStatusPresentation (the Processes table) agrees with the node table", () => {
  it("for every run status, and for queued-with-ahead and a stalled run", () => {
    const reg = createRunRegistry({ hub: createEventHub() });
    for (const status of RUN_STATUSES) {
      const r = reg.createRun({ kind: "test", label: status });
      if (status !== "queued") reg.transition(r.runId, "running");
      if (status !== "queued" && status !== "running") reg.transition(r.runId, status);
      const view = reg.getRun(r.runId)!;
      const viaNode = nodeStatusPresentation(nodeRunView(view.nodeId ?? "", view, undefined, { hasMedia: true }), "always");
      expect(runStatusPresentation(view)).toEqual(viaNode);
      expect(runStatusPresentation(view).label.toLowerCase().startsWith(status === "running" ? "running" : status)).toBe(true);
    }
    const stalled = { ...(reg.getRun(reg.createRun({ kind: "t", label: "s", lane: "x" }).runId) as RunView), status: "running" as const, stalled: true };
    expect(runStatusPresentation(stalled)).toMatchObject({ label: "Stalled", tone: "warn" });
  });
});

describe("the legacy read adapter (deleted with the S8 migration)", () => {
  it("maps the old words through the migration's table", () => {
    expect(readLegacyStatus({ status: "queued" })).toEqual({ lastRun: { status: "interrupted", at: 0, error: ORPHAN_ERROR } });
    expect(readLegacyStatus({ status: "generating", runId: "run_1" })).toEqual({ lastRun: { status: "interrupted", at: 0, error: ORPHAN_ERROR }, yieldsTo: "run_1" });
    expect(readLegacyStatus({ status: "running", lastRunAt: 99 })?.lastRun).toMatchObject({ status: "interrupted", at: 99 });
    expect(readLegacyStatus({ status: "failed", error: "quota" })).toEqual({ lastRun: { status: "failed", at: 0, error: "quota" } });
    expect(readLegacyStatus({ status: "error" })).toEqual({ lastRun: { status: "failed", at: 0, error: "failed" } });
    expect(readLegacyStatus({ status: "failed", error: "Interrupted — the app closed while this was generating." })?.lastRun).toMatchObject({ status: "interrupted" });
    expect(readLegacyStatus({ status: "cancelled" })).toEqual({ lastRun: { status: "cancelled", at: 0 } });
    expect(readLegacyStatus({ status: "done", progressNote: "812 words · en", lastResultNodeId: "tr1", lastRunAt: 7 })).toEqual({ lastRun: { status: "done", at: 7, note: "812 words · en", resultNodeId: "tr1" } });
    for (const quiet of ["ready", "idle", "processing", "some-plugin-word"]) expect(readLegacyStatus({ status: quiet }), quiet).toBeUndefined();
    expect(readLegacyStatus({ status: "failed", lastRun: { status: "done", at: 1 } })).toBeUndefined(); // a lastRun wins: the word is never read
    expect(readLegacyStatus({})).toBeUndefined();
    expect(readLegacyStatus(undefined)).toBeUndefined();
  });

  it("a stale 'running' reads Interrupted; a stamped live word yields to the run the registry still knows; a run always wins", () => {
    const reg = createRunRegistry({ hub: createEventHub() });
    const getRun = (id: string) => reg.getRun(id);
    // the transcriber saved mid-run by a closed app: no run, no lastRun → Interrupted
    const stale = resolveNodeStatus("t", undefined, undefined, { legacy: readLegacyStatus({ status: "running" }) }, getRun);
    expect(stale).toMatchObject({ status: "interrupted", live: false, error: ORPHAN_ERROR });
    expect(nodeStatusPresentation(stale, "always").blocksRun).toBe(false); // Run is enabled again
    // card 2 of a live batch: the batch run names card 1 only, card 2 carries the stamp
    const batch = reg.createRun({ kind: "gen.image", label: "x2", nodeId: "c1", canvasId: "cv" });
    reg.transition(batch.runId, "running");
    const card2 = resolveNodeStatus("c2", undefined, undefined, { legacy: readLegacyStatus({ status: "generating", runId: batch.runId }) }, getRun);
    expect(card2).toMatchObject({ status: "running", live: true, runId: batch.runId });
    // the run finished but the owner has not written the card yet: the run's own outcome, never a false Interrupted
    reg.transition(batch.runId, "done");
    expect(resolveNodeStatus("c2", undefined, undefined, { legacy: readLegacyStatus({ status: "generating", runId: batch.runId }) }, getRun).status).toBe("done");
    // a stamp the registry never heard of (a reload) → Interrupted
    expect(resolveNodeStatus("c3", undefined, undefined, { legacy: readLegacyStatus({ status: "queued", runId: "run_gone" }) }, getRun).status).toBe("interrupted");
    // the node's own active run beats every other source
    const own = reg.createRun({ kind: "py.transcribe", label: "t", nodeId: "t2", canvasId: "cv" });
    expect(resolveNodeStatus("t2", reg.activeForNode("t2"), { status: "failed", at: 1 }, { legacy: readLegacyStatus({ status: "failed" }) }, getRun)).toMatchObject({ status: "queued", live: true, runId: own.runId });
    // a stored lastRun beats the legacy read (and the word is never read then anyway)
    expect(resolveNodeStatus("x", undefined, { status: "cancelled", at: 1 }, {}, getRun).status).toBe("cancelled");
  });

  it("the orphan rule: a card born for a run with no media, no run and no outcome reads interrupted", () => {
    expect(resolveNodeStatus("o", undefined, undefined, { orphan: "interrupted", hasMedia: false })).toMatchObject({ status: "interrupted", orphaned: true });
    expect(resolveNodeStatus("o", undefined, undefined, { orphan: "interrupted", hasMedia: true }).status).toBe("idle");
  });
});
