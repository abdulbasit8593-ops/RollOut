/**
 * Reads leave no audit line (the final review's I6, FR-REV-05): a command labelled `risk: "read"` writes no action-log
 * entry, so the durable history and the Terminal's "cmd" narration never see it — the Storyboard's and the briefing's
 * polling cannot push a person's decisions (the trust switch, a spend approval, a gate) out of the history. A FAILED
 * read is still announced (`command.failed`), so the Terminal still warns. The label is enforced where a command is
 * registered: a spec labelled read that can undo (`undo` other than "none") or change structure (`structural`) is
 * refused, so a mutating command can never hide its calls behind the label.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createCommandBus } from "../src/kernel/commands/bus";
import { KernelError } from "../src/kernel/protocol/errors";
import type { CommandSpec } from "../src/kernel/protocol/commands";
import { createEventHub } from "../src/kernel/events/hub";
import { eventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { createHistory } from "../src/kernel/services/history";
import { historyKey, type HistoryPersistence } from "../src/kernel/services/historyIdb";
import { registerSpendCommands } from "../src/commands/defs/spend";
import { PlanSchema } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { installLogBridge } from "../src/state/logBridge";
import { termLog, useTerminal } from "../src/plugins/terminal/store";

/** an in-memory durable history store, FIFO-trimmed at `cap` like the real one */
function memPersistence() {
  const actions = new Map<string, unknown>();
  const p: HistoryPersistence = {
    append: async (store, ts, id, record) => {
      if (store === "actionHistory") actions.set(historyKey(ts, id), record);
    },
    tail: async () => [],
    count: async () => actions.size,
    trim: async (_store, cap) => {
      const keys = [...actions.keys()].sort();
      let removed = 0;
      while (keys.length - removed > cap) actions.delete(keys[removed++]!);
      return removed;
    },
    getRunKey: async () => undefined,
    putRunKey: async () => {},
  };
  return { p, actions };
}

describe("reads leave no audit line", () => {
  it("FR-REV-05: reads leave no action-log or durable-history line, so the trust switch stays in the history", async () => {
    resetUi();
    resetSurfaces();
    useTerminal.getState().clear();
    const pb = latestPlaybook("broll-voiceover")!;
    const plan = PlanSchema.parse({
      schema: "plan/1",
      id: "plan_reads",
      projectId: "proj_reads",
      title: "Reads",
      category: pb.category,
      playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
      source: { kind: "new", at: 1 },
      script: { source: "brief.txt", firstLine: "A line.", confirmedAt: 2, sections: [], lines: [] },
      gates: { brief: { state: "passed", at: 2 } },
      createdAt: 1,
      updatedAt: 1,
    });
    await (await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA)).put("plans", plan);

    const bus = createCommandBus();
    // the app's emit hook: the bus's events reach the hub the Terminal listens on
    bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: "proj_reads" }), emit: (name, payload, ctx) => eventHub.emit(name, payload, ctx) });
    registerSpendCommands(bus);
    const hub = createEventHub();
    const host = createPluginHost({
      bus,
      hub,
      runs: createRunRegistry({ hub }),
      media: createMediaService(),
      settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
      project: { current: () => "proj_reads", subscribe: () => () => {} },
    });
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const { p, actions } = memPersistence();
    const history = createHistory({ hub: createEventHub(), getRun: () => undefined, actionLog: bus.actionLog, persistence: p, debounceMs: 0, cap: 50 });
    const offBridge = installLogBridge({ hub: createEventHub(), actionLog: bus.actionLog, win: null });

    // a person switches trust on: a decision, in the action log with its source
    expect(await bus.dispatch("plan.setTrust", { planId: plan.id, stage: "frames", on: true }, { source: "ui" })).toMatchObject({ ok: true });
    // then the Storyboard and an agent poll — far more reads than the ring (200) and this history (50) hold
    const READS = ["plan.list", "plan.get", "plan.stage", "plan.briefing", "plan.validate", "plan.playbooks", "spend.list"];
    for (const spec of READS) expect(bus.getSpec(spec)?.risk, spec).toBe("read");
    for (let i = 0; i < 300; i++) {
      const name = READS[i % READS.length]!;
      const params = name === "plan.list" || name === "plan.playbooks" || name === "spend.list" ? {} : { planId: plan.id };
      const r = await bus.dispatch(name, params, { source: i % 2 ? "ui" : "agent" });
      expect(r.ok, `${name}: ${JSON.stringify(r)}`).toBe(true);
    }
    // a failed read is still a warning in the Terminal (command.failed), but no audit line either
    const failed = await bus.dispatch("plan.get", { planId: "plan_nowhere" }, { source: "agent" });
    expect(failed).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    const ring = bus.actionLog.entries().map((e) => e.name);
    expect(ring).toEqual(["plan.setTrust"]); // the reads left no line
    await new Promise((res) => setTimeout(res, 10));
    await history.flush();
    const kept = [...actions.values()].map((a) => (a as { name: string }).name);
    expect(kept).toEqual(["plan.setTrust"]); // the trust switch is still in the durable history
    const lines = termLog.entries();
    expect(lines.filter((l) => l.tag === "cmd" && l.level === "debug" && READS.some((n) => l.text.startsWith(`${n} ·`)))).toEqual([]); // no narration of reads
    expect(lines.some((l) => l.tag === "cmd" && l.text.startsWith("plan.setTrust"))).toBe(true);
    expect(lines.some((l) => l.level === "warn" && l.text.startsWith("plan.get failed"))).toBe(true);
    offBridge();
    history.stop();
  });

  it("a command labelled read that can undo or change structure is refused at registration", () => {
    const bus = createCommandBus();
    const spec = (name: string, over: Partial<CommandSpec>): CommandSpec => ({ name, title: name, description: "test", params: z.object({}), undo: "none", agentVisible: true, risk: "read", ...over });
    const refusal = (s: CommandSpec): KernelError => {
      try {
        bus.registerCommand(s, () => undefined);
      } catch (e) {
        return e as KernelError;
      }
      throw new Error(`${s.name} registered`);
    };
    for (const [name, over, why] of [
      ["test.readBoundary", { undo: "boundary" }, 'declares undo "boundary"'],
      ["test.readInternal", { undo: "internal" }, 'declares undo "internal"'],
      ["test.readStructural", { structural: true }, "is structural"],
    ] as const) {
      const e = refusal(spec(name, over));
      expect(e, name).toBeInstanceOf(KernelError);
      expect(e.code, name).toBe("BAD_COMMAND");
      expect(e.message, name).toBe(`"${name}" is labelled read but ${why}: a read changes nothing.`);
      expect(bus.getSpec(name), name).toBeUndefined();
    }
    // a read that only looks registers; so does a mutating command labelled change
    expect(() => bus.registerCommand(spec("test.readOnly", {}), () => undefined)).not.toThrow();
    expect(() => bus.registerCommand(spec("test.changeBoundary", { risk: "change", undo: "boundary", structural: true }), () => undefined)).not.toThrow();
  });
});
