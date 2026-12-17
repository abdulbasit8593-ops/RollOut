/**
 * Task J: review, gates, trust and the script gate through the REAL host:
 * picks vs approvals, an agent's approval refused unless a person switched
 * trust on for the stage, the trust switch in the action log, the stage
 * machine (canMake, blockers, force) and the script gate. Plans, takes and
 * marks are seeded into the plugin database before the plugin's first read.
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
import { PlanSchema, type Mark, type Page, type Plan, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { canMake, partStateOf, stageOfPart, stageView } from "../src/plugins/production/stages";

let seq = 0;
function makeHost() {
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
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
    project: { current: () => "proj_1", subscribe: () => () => {} },
  });
  return { bus, hub, host };
}

function slot(id: string, order: number) {
  return { id, section: "H1", kind: "broll", order, words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {} };
}
function seedPlan(over: Partial<Plan> = {}): Plan {
  const pb = latestPlaybook("broll-voiceover")!;
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_${++seq}`,
    projectId: "proj_1",
    title: "Ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    source: { kind: "new", at: 1 },
    script: { source: "brief.txt", firstLine: "Hook 1:", confirmedAt: 5, sections: [], lines: [] },
    slots: [slot("B-001", 1), slot("B-002", 2)],
    gates: { brief: { state: "passed", at: 5 }, plan: { state: "passed", at: 6 } },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}
const takeOf = (plan: Plan, slotId: string, part: Take["part"], n = 1, status: Take["status"] = "arrived"): Take => ({
  id: `take_${slotId}_${part}_${n}`, planId: plan.id, slotId, part, n, kind: part === "video" ? "video" : "image", status, settings: {}, refsUsed: [], source: "upload", createdAt: n,
});

async function withSeed(plan: Plan, takes: Take[] = []) {
  resetUi();
  resetSurfaces();
  const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
  await raw.put("plans", plan);
  for (const t of takes) await raw.put("takes", t);
  const h = makeHost();
  h.host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  await h.host.activateAll();
  const call = async (name: string, params: unknown, source: "ui" | "agent" | "keyboard" = "agent") => h.bus.dispatch(name, params, { source });
  const marks = async () => ((await call("plan.get", { planId: plan.id, include: ["marks"] })) as { value: { marks: Page<Mark> } }).value.marks.items;
  return { ...h, call, marks, plan };
}
const ok = (r: { ok: boolean; value?: unknown }) => {
  expect(r.ok).toBe(true);
  return r.value as Record<string, unknown>;
};

describe("review: picks, approvals and trust", () => {
  it("FR-REV-02: the approve command is refused for an agent", async () => {
    const plan = seedPlan();
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    const r = await call("plan.approve", { takeId: t.id }, "agent");
    expect(r).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect((r as { error: { message: string } }).error.message).toContain('"trust this phase"');
    expect(await marks()).toEqual([]);
  });

  it("FR-REV-02: a pick and an approval are different records", async () => {
    const plan = seedPlan();
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    const pick = ok(await call("plan.pick", { takeId: t.id }, "agent"));
    expect(pick.approvedByTrust).toBe(false);
    let ms = await marks();
    expect(ms.map((m) => [m.kind, m.by, m.stage])).toEqual([["pick", "agent", "frames"]]);
    expect(partStateOf(plan, plan.slots[0]!, "frame", [t], ms)).toBe("picked");
    ok(await call("plan.approve", { takeId: t.id }, "ui"));
    ms = await marks();
    expect(ms.map((m) => [m.kind, m.by])).toEqual([["pick", "agent"], ["approve", "person"]]);
    expect(partStateOf(plan, plan.slots[0]!, "frame", [t], ms)).toBe("approved");
  });

  it("FR-REV-05: with trust on, an agent's approval is recorded as approved by trust", async () => {
    const plan = seedPlan();
    const f = takeOf(plan, "B-001", "frame");
    const g = takeOf(plan, "B-002", "frame");
    const v = takeOf(plan, "B-001", "video");
    const { call, marks } = await withSeed(plan, [f, g, v]);
    ok(await call("plan.setTrust", { planId: plan.id, stage: "frames", on: true }, "ui"));
    expect(ok(await call("plan.approve", { takeId: f.id }, "agent"))).toMatchObject({ by: "trust" });
    expect(ok(await call("plan.pick", { takeId: g.id }, "agent"))).toMatchObject({ approvedByTrust: true });
    const ms = await marks();
    expect(ms.map((m) => [m.slotId, m.kind, m.by, m.stage])).toEqual([["B-001", "approve", "trust", "frames"], ["B-002", "pick", "agent", "frames"], ["B-002", "approve", "trust", "frames"]]);
    // trust is per stage: the switch for frames does not cover videos
    expect(await call("plan.approve", { takeId: v.id }, "agent")).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("FR-REV-05: only a person switches trust, and the switch is in the history", async () => {
    const plan = seedPlan();
    const { call, bus } = await withSeed(plan);
    expect(await call("plan.setTrust", { planId: plan.id, stage: "frames", on: true }, "agent")).toMatchObject({ ok: false });
    expect(bus.actionLog.entries().some((e) => e.name === "plan.setTrust" && e.ok)).toBe(false);
    ok(await call("plan.setTrust", { planId: plan.id, stage: "frames", on: true }, "ui"));
    const entry = bus.actionLog.entries().find((e) => e.name === "plan.setTrust" && e.ok);
    expect(entry).toMatchObject({ source: "ui" });
    const got = ok(await call("plan.get", { planId: plan.id })).plan as Plan;
    expect(got.trust.frames).toMatchObject({ on: true });
    expect(await call("plan.setTrust", { planId: plan.id, stage: "no-such-stage", on: true }, "ui")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("FR-REV-01: a person approves and sends back with a note", async () => {
    const plan = seedPlan();
    const a = takeOf(plan, "B-001", "frame");
    const b = takeOf(plan, "B-002", "frame");
    const { call, marks } = await withSeed(plan, [a, b]);
    ok(await call("plan.approve", { takeId: a.id, note: "good light" }, "keyboard"));
    ok(await call("plan.redo", { takeId: b.id, note: "the hands are wrong" }, "ui"));
    const ms = await marks();
    expect(ms.map((m) => [m.slotId, m.kind, m.by, m.note])).toEqual([["B-001", "approve", "person", "good light"], ["B-002", "redo", "person", "the hands are wrong"]]);
    expect(partStateOf(plan, plan.slots[1]!, "frame", [b], ms)).toBe("redo");
    ok(await call("plan.clearMark", { planId: plan.id, slotId: "B-002", part: "frame" }, "ui"));
    expect(partStateOf(plan, plan.slots[1]!, "frame", [b], await marks())).toBe("to-review"); // the latest mark wins; clear goes back to the takes
  });

  it("FR-REV-02: an agent cannot send back a person's approval", async () => {
    const plan = seedPlan();
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    ok(await call("plan.approve", { takeId: t.id }, "ui"));
    expect(await call("plan.redo", { takeId: t.id, note: "no" }, "agent")).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(partStateOf(plan, plan.slots[0]!, "frame", [t], await marks())).toBe("approved");
    ok(await call("plan.redo", { takeId: t.id }, "ui")); // a person may
  });

  it("FR-REV-02: an agent cannot clear a person's approval", async () => {
    const plan = seedPlan();
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    ok(await call("plan.approve", { takeId: t.id }, "keyboard"));
    expect(await call("plan.clearMark", { planId: plan.id, slotId: "B-001", part: "frame" }, "agent")).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(partStateOf(plan, plan.slots[0]!, "frame", [t], await marks())).toBe("approved");
    ok(await call("plan.clearMark", { planId: plan.id, slotId: "B-001", part: "frame" }, "ui"));
  });

  it("FR-REV-02: an agent's pick never displaces a person's approval", async () => {
    const plan = seedPlan();
    const a = takeOf(plan, "B-001", "frame", 1);
    const b = takeOf(plan, "B-001", "frame", 2);
    const { call, marks } = await withSeed(plan, [a, b]);
    ok(await call("plan.approve", { takeId: a.id }, "ui"));
    expect(await call("plan.pick", { takeId: b.id }, "agent")).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    const ms = await marks();
    expect(ms.map((m) => m.kind)).toEqual(["approve"]);
    expect(partStateOf(plan, plan.slots[0]!, "frame", [a, b], ms)).toBe("approved");
  });

  it("FR-REV-02: an approval made by trust can be overridden by an agent", async () => {
    const plan = seedPlan({ trust: { frames: { on: true, at: 1 } } });
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    expect(ok(await call("plan.approve", { takeId: t.id }, "agent"))).toMatchObject({ by: "trust" });
    ok(await call("plan.redo", { takeId: t.id, note: "on second thought" }, "agent"));
    expect(partStateOf(plan, plan.slots[0]!, "frame", [t], await marks())).toBe("redo");
  });

  it("a read-only plan refuses marks", async () => {
    const plan = seedPlan({ readOnly: true });
    const t = takeOf(plan, "B-001", "frame");
    const { call, marks } = await withSeed(plan, [t]);
    for (const [name, p] of [["plan.approve", { takeId: t.id }], ["plan.pick", { takeId: t.id }], ["plan.redo", { takeId: t.id }], ["plan.clearMark", { planId: plan.id, slotId: "B-001", part: "frame" }]] as const) {
      expect(await call(name, p, "ui"), name).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    }
    expect(await call("plan.setTrust", { planId: plan.id, stage: "frames", on: true }, "ui")).toMatchObject({ ok: false, error: { code: "REJECTED" } });
    expect(await marks()).toEqual([]);
  });
});

describe("the stage machine", () => {
  it("FR-REV-03: generation waits for the plan gate", () => {
    const plan = seedPlan({ gates: { brief: { state: "passed", at: 5 } } });
    const r = canMake(plan, "B-001", "frame", [], []);
    expect(r.ok).toBe(false);
    expect(canMake({ ...plan, gates: { ...plan.gates, plan: { state: "passed", at: 6 } } }, "B-001", "frame", [], [])).toEqual({ ok: true });
    expect(stageView(plan, [], []).current).toBe("plan");
    const done = stageView(seedPlan({ gates: Object.fromEntries(latestPlaybook("broll-voiceover")!.stages.map((s) => [s.id, { state: "passed" as const, at: 1 }])) }), [], []);
    expect(done.current).toBe("deliver"); // everything passed: the last stage
  });

  it("FR-REV-03: no video from a frame a person has not approved", () => {
    const plan = seedPlan();
    const f = takeOf(plan, "B-001", "frame");
    const pick: Mark = { id: "m1", planId: plan.id, slotId: "B-001", part: "frame", takeId: f.id, kind: "pick", by: "agent", at: 10 };
    expect(canMake(plan, "B-001", "video", [f], [pick])).toEqual({ ok: false, reason: "No video from a frame a person has not approved (slot B-001)." });
    const approve: Mark = { ...pick, id: "m2", kind: "approve", by: "person", at: 11 };
    expect(canMake(plan, "B-001", "video", [f], [pick, approve])).toEqual({ ok: true });
    expect(canMake(plan, "B-001", "video", [f], [pick, approve, { ...pick, id: "m3", kind: "redo", at: 12 }]).ok).toBe(false);
    expect(stageOfPart(plan.playbook.frozen, "broll", "video")).toBe("videos");
  });

  it("FR-REV-03: passing a gate lists its blockers and needs force", async () => {
    const plan = seedPlan();
    const t = takeOf(plan, "B-001", "frame");
    const { call, bus } = await withSeed(plan, [t]);
    expect(await call("plan.passGate", { planId: plan.id, stage: "frames" }, "agent")).toMatchObject({ ok: false });
    const refused = (await call("plan.passGate", { planId: plan.id, stage: "frames" }, "ui")) as { ok: boolean; error: { code: string; message: string } };
    expect(refused).toMatchObject({ ok: false, error: { code: "NOT_READY" } });
    expect(refused.error.message).toContain("2 blockers");
    expect(refused.error.message).toContain("Slot B-001: the frame is waiting for review.");
    const view = ok(await call("plan.stage", { planId: plan.id })) as { current: string; stages: { id: string; state: string; blockersTotal: number }[] };
    expect(view.current).toBe("sheets");
    expect(view.stages.find((s) => s.id === "frames")).toMatchObject({ state: "todo", blockersTotal: 2 });
    const forced = ok(await call("plan.passGate", { planId: plan.id, stage: "frames", force: true }, "ui"));
    expect(forced.state).toBe("passed");
    expect((forced.blockers as string[]).length).toBe(2);
    const got = ok(await call("plan.get", { planId: plan.id })).plan as Plan;
    expect(got.gates.frames).toMatchObject({ state: "passed", forced: true });
    // a gate with nothing in the way passes without force and without the forced flag
    ok(await call("plan.passGate", { planId: plan.id, stage: "cut" }, "ui"));
    expect(((ok(await call("plan.get", { planId: plan.id })).plan as Plan).gates.cut)?.forced).toBeUndefined();
    // an agent may ask; the gate waits for the person
    ok(await call("plan.requestGate", { planId: plan.id, stage: "videos", note: "videos look done" }, "agent"));
    expect(((ok(await call("plan.get", { planId: plan.id })).plan as Plan).gates.videos)).toMatchObject({ state: "waiting", requestedBy: "agent" });
    expect(bus.actionLog.entries().some((e) => e.name === "plan.passGate" && e.source === "ui")).toBe(true);
  });

  it("FR-BRF-03: the script gate shows the file and first line and waits for a person", async () => {
    resetUi();
    resetSurfaces();
    const { bus, host } = makeHost();
    host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const created = (await bus.dispatch("plan.create", { title: "Gate", playbookId: "broll-voiceover", script: { source: "brief.txt", text: "Hook 1:\nYour hair is thinning.\nBody:\nMeet the serum." } }, { source: "agent" })) as { value: { planId: string } };
    const planId = created.value.planId;
    const stage = ok(await bus.dispatch("plan.stage", { planId }, { source: "agent" })) as { current: string; script: { source: string; firstLine: string; confirmed: boolean } };
    expect(stage.current).toBe("brief");
    expect(stage.script).toEqual({ source: "brief.txt", firstLine: "Hook 1:", confirmed: false });
    const plan = ok(await bus.dispatch("plan.get", { planId }, { source: "agent" })).plan as Plan;
    const blocked = canMake(plan, "B-001", "frame", [], []);
    expect(blocked).toEqual({ ok: false, reason: 'Waiting for a person to confirm the script: brief.txt — "Hook 1:"' });
    expect(await bus.dispatch("plan.confirmScript", { planId }, { source: "agent" })).toMatchObject({ ok: false });
    expect(((await bus.dispatch("plan.get", { planId }, { source: "agent" })) as { value: { plan: Plan } }).value.plan.script.confirmedAt).toBeUndefined();
    ok(await bus.dispatch("plan.confirmScript", { planId }, { source: "ui" }));
    const after = ok(await bus.dispatch("plan.get", { planId }, { source: "agent" })).plan as Plan;
    expect(after.script.confirmedAt).toBeTypeOf("number");
    expect(after.gates.brief).toMatchObject({ state: "passed", at: after.script.confirmedAt });
    expect(ok(await bus.dispatch("plan.stage", { planId }, { source: "agent" })).current).toBe("plan");
  });
});
