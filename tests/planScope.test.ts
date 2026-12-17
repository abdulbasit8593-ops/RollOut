/**
 * A person's plan stays the person's (the final review's M1 and I3), through the real host and bus:
 *   - a plan is reached only from its own project: every plan.* command that names another project's plan, or one of
 *     its takes, answers NOT_FOUND and changes nothing there (FR-PLN-01);
 *   - an agent's stored plan edit after a person passed the plan gate puts the gate back to waiting (FR-REV-03);
 *   - an agent may not remove a slot a person approved work on, nor change its kind, prompts, models or words
 *     (FR-REV-02);
 *   - only a person undoes or redoes a plan edit: an agent's history.undo / history.redo on the plan is FORBIDDEN and
 *     changes nothing, so an undo / redo can never put an agent's edit in force behind a gate a person passed (FR-REV-03).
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
import { resetHistoryProviders } from "../src/kernel/registry/history";
import { registerSpendCommands } from "../src/commands/defs/spend";
import { registerHistoryCommands } from "../src/commands/defs/history";
import { PlanSchema, type Mark, type Plan, type Slot, type Take } from "../src/kernel/protocol/harness";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA } from "../src/plugins/production/repo";
import { parseScriptText } from "../src/plugins/production/script";
import { resetPlanHistory } from "../src/plugins/production/planHistory";
import { APPROVED_WORK_MESSAGE } from "../src/plugins/production/planCommands";
import { STORYBOARD_SURFACE } from "../src/plugins/production/surface";

const TEXT = "Hook 1:\nYour hair is thinning. It is not your fault.\nBody:\nMeet the serum.";
const pb = latestPlaybook("broll-voiceover")!;
const slot = (id: string, over: Partial<Slot> = {}): Slot => ({ id, section: "H1", kind: "broll", order: 1, words: "", idea: id, why: "", product: false, refs: [], prompts: {}, models: {}, ...over });
/** slots that rebuild the script word for word */
const good = (): Slot[] => [
  slot("s1", { order: 1, words: "Your hair is thinning.", idea: "a mirror", prompts: { frame: "A man looks in a mirror." } }),
  slot("s2", { order: 2, words: "It is not your fault.", idea: "a shrug", prompts: { frame: "A man shrugs." } }),
  slot("s3", { order: 3, section: "B", words: "Meet the serum.", idea: "a bottle" }),
];

let seq = 0;
function plan(projectId: string, over: Partial<Plan> = {}): Plan {
  const at = Date.now();
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_scope_${++seq}`,
    projectId,
    title: `Ad ${seq}`,
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    source: { kind: "new", at },
    script: { ...parseScriptText(TEXT, "brief.txt"), confirmedAt: at },
    slots: good(),
    gates: { brief: { state: "passed", at }, plan: { state: "passed", at } },
    createdAt: at,
    updatedAt: at,
    ...over,
  });
}
const take = (p: Plan, id: string, slotId: string): Take => ({ id, planId: p.id, slotId, part: "frame", n: 1, kind: "image", status: "arrived", handle: { src: "blob", key: `take:${id}` }, settings: {}, refsUsed: [], source: "upload", createdAt: 1 });
const mark = (p: Plan, t: Take, by: Mark["by"], kind: Mark["kind"] = "approve", at = 10): Mark => ({ id: `mark_${t.id}_${kind}_${by}_${at}`, planId: p.id, slotId: t.slotId, part: t.part, takeId: t.id, kind, by, at, stage: "frames" });

/** the plans, takes and marks are stored BEFORE the plugin's repo reads (it reads each store once per session) */
async function setup(seed: { plans: Plan[]; takes?: Take[]; marks?: Mark[] }, open: { project: string }) {
  resetUi();
  resetSurfaces();
  resetHistoryProviders();
  resetPlanHistory();
  const raw = await openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA);
  for (const p of seed.plans) await raw.put("plans", p);
  for (const t of seed.takes ?? []) await raw.put("takes", t);
  for (const m of seed.marks ?? []) await raw.put("marks", m);
  const bus = createCommandBus();
  bus.setHooks({ availability: () => ({ canvasOpen: false, projectOpen: true }), context: () => ({ projectId: open.project }) });
  registerSpendCommands(bus);
  registerHistoryCommands(bus);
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
    project: { current: () => open.project, subscribe: () => () => {} },
  });
  host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  await host.activateAll();
  const call = (name: string, params: unknown, source: "agent" | "ui" | "keyboard" = "agent") => bus.dispatch(name, params, { source });
  const get = async (planId: string): Promise<{ plan: Plan; marks: Mark[] }> => {
    const r = await call("plan.get", { planId, include: ["marks"] });
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    const v = r.value as { plan: Plan; marks: { items: Mark[] } };
    return { plan: v.plan, marks: v.marks.items };
  };
  return { bus, call, get };
}

describe("a plan belongs to its project", () => {
  it("FR-PLN-01: a plan of another project is not found from this one", async () => {
    const a = plan("proj_A");
    const b = plan("proj_B", { script: { ...parseScriptText(TEXT, "brief.txt") }, gates: { brief: { state: "waiting" } } });
    const tb = take(b, "take_scope_b1", "s1");
    const open = { project: "proj_A" };
    const t = await setup({ plans: [a, b], takes: [tb] }, open);

    const asks: [string, unknown, "agent" | "ui"][] = [
      ["plan.get", { planId: b.id }, "agent"],
      ["plan.archive", { planId: b.id, archived: true }, "ui"],
      ["plan.propose", { planId: b.id, slots: good() }, "agent"],
      ["plan.validate", { planId: b.id }, "agent"],
      ["plan.patch", { planId: b.id, ops: [{ op: "setSlot", slotId: "s1", fields: { idea: "x" } }] }, "agent"],
      ["plan.clearMark", { planId: b.id, slotId: "s1", part: "frame" }, "agent"],
      ["plan.setTrust", { planId: b.id, stage: "frames", on: true }, "ui"],
      ["plan.requestGate", { planId: b.id, stage: "plan" }, "agent"],
      ["plan.passGate", { planId: b.id, stage: "plan", force: true }, "ui"],
      ["plan.confirmScript", { planId: b.id }, "ui"],
      ["plan.stage", { planId: b.id }, "agent"],
      ["plan.briefing", { planId: b.id }, "agent"],
      ["plan.generate", { planId: b.id, part: "frame" }, "agent"],
      ["plan.runChecks", { planId: b.id }, "agent"],
      ["plan.cut", { planId: b.id }, "agent"],
      ["plan.buildCanvas", { planId: b.id }, "agent"],
      ["plan.approve", { takeId: tb.id }, "ui"],
      ["plan.pick", { takeId: tb.id }, "agent"],
      ["plan.redo", { takeId: tb.id, note: "again" }, "agent"],
      ["plan.showTake", { takeId: tb.id }, "agent"],
      ["plan.takeChain", { takeId: tb.id }, "agent"],
    ];
    for (const [name, params, source] of asks) {
      const r = await t.call(name, params, source);
      expect(r, name).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    }
    expect(await t.call("plan.get", { planId: b.id })).toMatchObject({ ok: false, error: { message: `No plan "${b.id}" in this project.` } });
    // the open project's own plan answers, and the list shows only it
    expect((await t.get(a.id)).plan.id).toBe(a.id);
    const list = await t.call("plan.list", {});
    expect(list.ok && (list.value as { plans: { id: string }[] }).plans.map((p) => p.id)).toEqual([a.id]);

    // from its own project, B is found — and nothing above changed it
    open.project = "proj_B";
    const after = await t.get(b.id);
    expect(after.plan).toMatchObject({ archived: false, slots: b.slots, trust: {}, gates: { brief: { state: "waiting" } } });
    expect(after.plan.script.confirmedAt).toBeUndefined();
    expect(after.plan.gates.plan).toBeUndefined();
    expect(after.marks).toEqual([]);
  });
});

describe("a person's yes holds against an agent's plan edits", () => {
  it("FR-REV-03: an agent's plan edit after the plan gate puts the gate back to waiting", async () => {
    const a = plan("proj_A");
    const t = await setup({ plans: [a] }, { project: "proj_A" });
    expect((await t.get(a.id)).plan.gates.plan?.state).toBe("passed");

    const out = await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { idea: "a closer mirror" } }] });
    expect(out).toMatchObject({ ok: true, value: { ok: true, stored: true, reopenedGate: "plan" } });
    const gate = (await t.get(a.id)).plan.gates.plan!;
    expect(gate).toMatchObject({ state: "waiting", requestedBy: "agent" });
    expect(gate.requestedAt).toBeTypeOf("number");
    // nothing more is made until a person passes it again
    const gen = await t.call("plan.generate", { planId: a.id, part: "frame" });
    expect(gen).toMatchObject({ ok: false, error: { code: "NOT_READY" } });
    if (!gen.ok) expect(gen.error.message).toContain("pass the plan gate");
    const stage = await t.call("plan.stage", { planId: a.id });
    expect(stage.ok && (stage.value as { current: string }).current).toBe("plan"); // the plan is back at its gate
    expect(stage.ok && (stage.value as { stages: { id: string; state: string; requestedBy?: string }[] }).stages.find((s) => s.id === "plan")).toMatchObject({ state: "waiting", requestedBy: "agent" });

    // the person passes it again; a re-proposal from an agent opens it again
    expect(await t.call("plan.passGate", { planId: a.id, stage: "plan" }, "ui")).toMatchObject({ ok: true });
    expect(await t.call("plan.propose", { planId: a.id, slots: good() })).toMatchObject({ ok: true, value: { stored: true, reopenedGate: "plan" } });
    expect((await t.get(a.id)).plan.gates.plan?.state).toBe("waiting");

    // a person's own edit keeps a passed gate passed
    expect(await t.call("plan.passGate", { planId: a.id, stage: "plan" }, "ui")).toMatchObject({ ok: true });
    const mine = await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s2", fields: { idea: "a slow shrug" } }] }, "ui");
    expect(mine.ok && (mine.value as { reopenedGate?: string }).reopenedGate).toBeUndefined();
    expect((await t.get(a.id)).plan.gates.plan?.state).toBe("passed");
  });

  it("FR-REV-03: an agent's history.undo / history.redo on the plan is refused and changes neither the plan nor its gates", async () => {
    const a = plan("proj_A");
    const t = await setup({ plans: [a] }, { project: "proj_A" });
    const settle = () => new Promise((r) => setTimeout(r, 20)); // an undo writes the plan in the background
    const idea = async () => (await t.get(a.id)).plan.slots.find((s) => s.id === "s1")?.idea;

    // an agent's edit after the person passed the plan gate: the gate goes back to waiting
    expect(await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { idea: "an agent's mirror" } }] })).toMatchObject({ ok: true, value: { stored: true, reopenedGate: "plan" } });

    const refused = async (name: "history.undo" | "history.redo") => {
      const before = (await t.get(a.id)).plan;
      const r = await t.call(name, { surface: STORYBOARD_SURFACE }, "agent");
      expect(r, name).toMatchObject({ ok: false, error: { code: "FORBIDDEN", message: "Only a person can undo or redo a plan edit; an agent changes a plan with plan.patch." } });
      await settle();
      const after = (await t.get(a.id)).plan;
      expect(after.slots).toEqual(before.slots);
      expect(after.references).toEqual(before.references);
      expect(after.gates).toEqual(before.gates);
    };
    // the agent cannot take its edit back behind the person's back (the plan would read as the person passed it)
    await refused("history.undo");
    expect(await idea()).toBe("an agent's mirror");

    // the person's Ctrl+Z (keyboard) undoes it; the gate stays waiting
    expect(await t.call("history.undo", { surface: STORYBOARD_SURFACE }, "keyboard")).toMatchObject({ ok: true, value: { applied: true, provider: "plan" } });
    await settle();
    expect(await idea()).toBe("a mirror");
    expect((await t.get(a.id)).plan.gates.plan?.state).toBe("waiting");
    // the person passes the gate again; the agent's redo would put its edit in force behind that pass: refused
    expect(await t.call("plan.passGate", { planId: a.id, stage: "plan" }, "ui")).toMatchObject({ ok: true });
    await refused("history.redo");
    expect(await idea()).toBe("a mirror");
    expect((await t.get(a.id)).plan.gates.plan?.state).toBe("passed");

    // the person's own redo still works (the Storyboard's buttons and keys)
    expect(await t.call("history.redo", { surface: STORYBOARD_SURFACE }, "ui")).toMatchObject({ ok: true, value: { applied: true, provider: "plan" } });
    await settle();
    expect(await idea()).toBe("an agent's mirror");
  });

  it("FR-REV-02: an agent cannot remove or rewrite a slot a person approved work on", async () => {
    const a = plan("proj_A");
    const t1 = take(a, "take_scope_a1", "s1");
    const t2 = take(a, "take_scope_a2", "s2");
    // a person approved s1's frame; s2's frame was approved by TRUST (an agent's approval under a person's switch)
    const t = await setup({ plans: [a], takes: [t1, t2], marks: [mark(a, t1, "person"), mark(a, t2, "trust")] }, { project: "proj_A" });

    const refused = async (params: unknown, what: string) => {
      const r = await t.call(what, params);
      expect(r, JSON.stringify(params)).toMatchObject({ ok: false, error: { code: "FORBIDDEN", message: APPROVED_WORK_MESSAGE } });
    };
    await refused({ planId: a.id, ops: [{ op: "removeSlot", slotId: "s1" }] }, "plan.patch");
    await refused({ planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { prompts: { frame: "A woman looks in a mirror." } } }] }, "plan.patch");
    await refused({ planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { models: { frame: "some-model" } } }] }, "plan.patch");
    await refused({ planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { words: "Your hair is going." } }] }, "plan.patch");
    await refused({ planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { kind: "sheet" } }] }, "plan.patch");
    // a proposal that drops it (or rewrites it) is refused whole
    const [s1, s2, s3] = good();
    await refused({ planId: a.id, slots: [{ ...s1!, id: "s1b" }, s2, s3] }, "plan.propose");
    await refused({ planId: a.id, slots: [{ ...s1!, prompts: { frame: "Something else." } }, s2, s3] }, "plan.propose");
    expect((await t.get(a.id)).plan.slots.find((s) => s.id === "s1")?.prompts).toEqual({ frame: "A man looks in a mirror." });

    // what did not make the person's approved work may change; a trust approval protects nothing
    expect(await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { idea: "a mirror, closer" } }] })).toMatchObject({ ok: true, value: { stored: true } });
    expect(await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s2", fields: { prompts: { frame: "A man shrugs slowly." } } }] })).toMatchObject({ ok: true, value: { stored: true } });
    // a person may change it
    expect(await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { prompts: { frame: "A woman looks in a mirror." } } }] }, "ui")).toMatchObject({ ok: true, value: { stored: true } });
    // once the person clears their approval, the slot is free again
    expect(await t.call("plan.clearMark", { planId: a.id, slotId: "s1", part: "frame" }, "ui")).toMatchObject({ ok: true });
    expect(await t.call("plan.patch", { planId: a.id, ops: [{ op: "setSlot", slotId: "s1", fields: { prompts: { frame: "A man in a mirror." } } }] })).toMatchObject({ ok: true, value: { stored: true } });
  });
});
