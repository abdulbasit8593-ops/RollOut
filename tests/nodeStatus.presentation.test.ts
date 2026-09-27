/**
 * The node status standard, S4 — the ONE presentation every surface reads
 * (src/canvas/status/presentation.ts), the per-node read (useNodeStatus's
 * pure resolution):
 *   - every NodeStatus (+ "unknown") x the flags x both modes yields a
 *     presentation, and none of it throws (I20);
 *   - a malformed lastRun reads "unknown";
 *   - "problems" hides idle and done, "always" shows everything;
 *   - showCancel only when live && cancellable, blocksRun === live;
 *   - runStatusPresentation (Processes) agrees with the node table;
 *   - a word a closed app left was migrated (SCHEMA_VERSION 13) into a
 *     lastRun that reads Interrupted; a run always wins over the outcome.
 */
import { describe, expect, it } from "vitest";
import { NODE_STATUSES, RUN_STATUSES, type NodeStatus } from "../src/kernel/protocol/status";
import { nodeRunView, ORPHAN_ERROR, type NodeRunView } from "../src/kernel/runs/nodeView";
import { createRunRegistry, type RunView } from "../src/kernel/runs/runRegistry";
import { nodeStatusPresentation, runStatusPresentation, STALLED_DETAIL, type StatusMode } from "../src/canvas/status/presentation";
import { resolveNodeStatus } from "../src/canvas/status/useNodeStatus";
import { rewriteStatusWords } from "../src/storage/migrations";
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

describe("resolving a node's status (the run, else lastRun, else the orphan rule — node data has no word since SCHEMA_VERSION 13)", () => {
  it("a word a closed app left behind was migrated into a lastRun, and reads Interrupted; a run always wins", () => {
    const reg = createRunRegistry({ hub: createEventHub() });
    // the transcriber saved mid-run by a closed app: the v13 migration wrote an interrupted lastRun
    const migrated = rewriteStatusWords({ status: "running", progressPct: 40 }, 5);
    const stale = resolveNodeStatus("t", undefined, migrated.lastRun, {});
    expect(stale).toMatchObject({ status: "interrupted", live: false, error: ORPHAN_ERROR });
    expect(nodeStatusPresentation(stale, "always").blocksRun).toBe(false); // Run is enabled again
    // every card of a live batch is in its run's nodeIds (S6): card 2 reads the run itself
    const batch = reg.createRun({ kind: "gen.image", label: "x2", nodeIds: ["c1", "c2"], canvasId: "cv" });
    reg.started(batch.runId);
    expect(resolveNodeStatus("c2", reg.activeForNode("c2"), undefined, {})).toMatchObject({ status: "running", live: true, runId: batch.runId });
    // the node's own active run beats its stored outcome
    const own = reg.createRun({ kind: "py.transcribe", label: "t", nodeId: "t2", canvasId: "cv" });
    expect(resolveNodeStatus("t2", reg.activeForNode("t2"), { status: "failed", at: 1 }, {})).toMatchObject({ status: "queued", live: true, runId: own.runId });
    // a stored lastRun is read as it is; a status word in the data is never read (there is no adapter)
    expect(resolveNodeStatus("x", undefined, { status: "cancelled", at: 1 }, {}).status).toBe("cancelled");
    expect(resolveNodeStatus("y", undefined, undefined, {}).status).toBe("idle");
  });

  it("the orphan rule: a card born for a run with no media, no run and no outcome reads interrupted", () => {
    expect(resolveNodeStatus("o", undefined, undefined, { orphan: "interrupted", hasMedia: false })).toMatchObject({ status: "interrupted", orphaned: true });
    expect(resolveNodeStatus("o", undefined, undefined, { orphan: "interrupted", hasMedia: true }).status).toBe("idle");
  });
});
