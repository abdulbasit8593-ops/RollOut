/**
 * FR-KNW-07: the agent's briefing — the state, the rules in scope, the budget
 * and what is waiting — stays small (48 KB for a 400-slot plan) and says what
 * it left out. `buildBriefing` is pure; the registration is checked through
 * the real host: the agent door's source answers, and leaves with the plugin.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { openPluginDatabase } from "../src/kernel/services/pluginDb";
import { resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { getBriefingSource } from "../src/kernel/agent/briefing";
import { PlanSchema, type KnowledgeRecord, type Mark, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { buildBriefing } from "../src/plugins/production/briefing";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";

function planWith(n: number, over: Partial<Plan> = {}): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: "plan_b",
    projectId: "proj_1",
    title: "Big ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    provider: "prov",
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [], lines: [] },
    slots: Array.from({ length: n }, (_, i) => ({ id: `B-${String(i + 1).padStart(3, "0")}`, section: "H1", kind: "broll", order: i, words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {} })),
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 }, frames: { state: "waiting", requestedBy: "agent", requestedAt: 7 } },
    trust: { videos: { on: true, at: 1 } },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}
const rule = (i: number): KnowledgeRecord => ({
  id: `rule_${i}`, kind: "rule", title: `Rule ${i}`, text: `A prompt may not say the thing number ${i}. `.repeat(30), words: [], status: "active", scope: { level: i % 2 ? "brand" : "global", ...(i % 2 ? { target: "acme" } : {}) },
  binding: { kind: i % 3 ? "refusal" : "guidance", blanks: {} }, source: { codes: [] }, createdAt: 1, updatedAt: 1,
});
const take = (plan: Plan, slotId: string, part: Take["part"], n: number): Take => ({ id: `t_${slotId}_${part}_${n}`, planId: plan.id, slotId, part, n, kind: "image", status: "arrived", settings: {}, refsUsed: [], source: "upload", createdAt: n });

describe("the briefing", () => {
  it("FR-KNW-07: the briefing names the stage, the rules in scope, the budget and what is waiting", () => {
    const plan = planWith(3);
    const takes = [take(plan, "B-001", "frame", 1), take(plan, "B-002", "frame", 1)];
    const marks: Mark[] = [{ id: "m1", planId: plan.id, slotId: "B-002", part: "frame", kind: "redo", by: "person", note: "too dark", at: 9, stage: "frames" }];
    const b = buildBriefing({ plan, takes, marks, stage: "frames", rules: [rule(1), rule(2), rule(3)], spend: { approved: 100, used: 30, held: 10, remaining: 60 } });
    expect(b.plan).toMatchObject({ id: "plan_b", title: "Big ad", playbook: { id: "broll-voiceover", version: 1, label: "B-rolls over a voice-over" }, provider: "prov", readOnly: false });
    expect(b.stage.current).toBe("sheets");
    expect(b.stage.stages.map((s) => [s.id, s.state])[0]).toEqual(["brief", "passed"]);
    expect(b.slots.total).toBe(3);
    expect(b.slots.byState).toMatchObject({ "to-review": 1, redo: 1, nothing: 4 }); // 3 frames + 3 videos
    expect(b.waiting.toReview).toEqual([{ slotId: "B-001", part: "frame", takeIds: ["t_B-001_frame_1"] }]);
    expect(b.waiting.redo).toEqual([{ slotId: "B-002", part: "frame", note: "too dark" }]);
    expect(b.waiting.gatesRequested).toEqual(["frames"]);
    expect(b.waiting.scriptToConfirm).toBeUndefined();
    expect(b.budget).toEqual({ approved: 100, used: 30, held: 10, remaining: 60 });
    expect(b.rules).toMatchObject({ total: 3, byBinding: { refusal: 2, guidance: 1 } });
    expect(b.rules!.items.map((r) => r.id)).toEqual(["rule_1", "rule_2", "rule_3"]);
    expect(b.youMayNot.join(" | ")).toMatch(/approve takes in .*trust is off.*on for videos/);
    expect(b.youMayNot.join(" | ")).toContain("pass gates");
    expect(b.youMayNot.join(" | ")).toContain("spend more than 60 credits");
    expect(b.next.join(" | ")).toContain('plan.generate { part: "frame" }');
    expect(b.size.bytes).toBeGreaterThan(100);

    // no spend gate / no knowledge plugin: the parts are null, never invented; a waiting script and a read-only plan say so
    const bare = buildBriefing({ plan: planWith(0, { readOnly: true, script: { source: "a.txt", firstLine: "Hi", sections: [], lines: [] } }), takes: [], marks: [], rules: null, spend: null });
    expect(bare.budget).toBeNull();
    expect(bare.rules).toBeNull();
    expect(bare.waiting.scriptToConfirm).toEqual({ source: "a.txt", firstLine: "Hi" });
    expect(bare.youMayNot.join(" | ")).toContain("read-only plan");
    expect(bare.youMayNot.join(" | ")).toContain("spend without an approved amount");
    expect(bare.next[0]).toContain("a person must confirm the script");
  });

  it("FR-KNW-07: a 400-slot briefing stays under 48 KB and says what it left out", () => {
    const plan = planWith(400);
    const takes = plan.slots.map((s) => take(plan, s.id, "frame", 1));
    const rules = Array.from({ length: 120 }, (_, i) => rule(i + 1));
    const b = buildBriefing({ plan, takes, marks: [], rules, rulesTotal: 120, spend: { approved: 1, used: 0, held: 0, remaining: 1 } });
    expect(b.slots.total).toBe(400);
    expect(b.waiting.toReview).toHaveLength(50);
    expect(b.rules!.items).toHaveLength(50);
    expect(b.rules!.total).toBe(120);
    expect(b.stage.stages.find((s) => s.id === "frames")!.blockersTotal).toBe(400);
    expect(b.stage.stages.find((s) => s.id === "frames")!.blockers.length).toBeLessThanOrEqual(10);
    expect(b.size.bytes).toBeLessThan(48 * 1024);
    expect(b.size.bytes).toBe(new TextEncoder().encode(JSON.stringify(b)).length);
    expect(b.size.note).toContain("350 more parts to review");
    expect(b.size.note).toContain("70 more rules");
  });

  it("FR-KNW-07: the agent door's briefing source answers from the plan and leaves with the plugin", async () => {
    resetUi();
    resetSurfaces();
    const plan = planWith(2);
    const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
    await raw.put("plans", plan);
    const bus = createCommandBus();
    bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
    const hub = createEventHub();
    const host = createPluginHost({
      bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} }, project: { current: () => "proj_1", subscribe: () => () => {} },
    });
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const src = getBriefingSource();
    expect(src).not.toBeNull();
    const viaSource = (await src!({})) as { plan: { id: string }; budget: unknown; rules: unknown };
    expect(viaSource.plan.id).toBe("plan_b"); // the project's only plan
    expect(viaSource.budget).toBeNull(); // the spend gate and the knowledge plugin are not on this bare bus
    expect(viaSource.rules).toBeNull();
    const viaCommand = await bus.dispatch("plan.briefing", { planId: "plan_b", stage: "frames" }, { source: "agent" });
    expect(viaCommand).toMatchObject({ ok: true, value: { plan: { id: "plan_b" }, stage: { current: "sheets" } } });
    expect(await bus.dispatch("plan.briefing", { planId: "plan_b", stage: "nope" }, { source: "agent" })).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    await host.setEnabled("production", false);
    expect(getBriefingSource()).toBeNull();
  });
});
