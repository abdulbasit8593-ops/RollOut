/**
 * The plan check (FR-PLN-03, FR-PLN-02, FR-CHK-04): the pure validator, one
 * test per blocking fault code, and the three commands through the real
 * host — a proposal is stored whole or not at all, every fault is answered,
 * the script gate and a read-only import refuse, and a patch is undoable.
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
import { listHistoryProviders, resetHistoryProviders } from "../src/kernel/registry/history";
import { PlanSchema, type KnowledgeRecord, type Playbook, type Plan, type Reference, type Slot } from "../src/kernel/protocol/harness";
import * as knowledge from "../src/plugins/knowledge";
import * as production from "../src/plugins/production";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { PRODUCTION_DB, PRODUCTION_DB_SCHEMA, createPlanRepo } from "../src/plugins/production/repo";
import { parseScriptText } from "../src/plugins/production/script";
import { applyOps } from "../src/plugins/production/planOps";
import { resetPlanHistory } from "../src/plugins/production/planHistory";
import { validatePlan, type FaultCode } from "../src/plugins/production/validate";

const TEXT = "Hook 1:\nYour hair is thinning. It is not your fault.\nBody:\nMeet the serum.";
const script = parseScriptText(TEXT, "brief.txt");
const base = latestPlaybook("broll-voiceover")!;

const slot = (id: string, over: Partial<Slot> = {}): Slot => ({ id, section: "H1", kind: "broll", order: 1, words: "", idea: id, why: "", product: false, refs: [], prompts: {}, models: {}, ...over });
const ref = (id: string, role: Reference["role"] = "cast"): Reference => ({ id, name: id, role });
/** slots that rebuild both sections of the script */
const good = (): Slot[] => [slot("s1", { order: 1, words: "Your hair is thinning.", idea: "a mirror" }), slot("s2", { order: 2, words: "It is not your fault.", idea: "a shrug" }), slot("s3", { order: 3, section: "B", words: "Meet the serum.", idea: "a bottle" })];
const run = (o: { slots?: Slot[]; references?: Reference[]; playbook?: Playbook; rules?: KnowledgeRecord[] }) => validatePlan({ script, references: o.references ?? [], slots: o.slots ?? good(), playbook: o.playbook ?? base, rules: o.rules ?? [] });
const codes = (r: { faults: { code: FaultCode }[] }): FaultCode[] => r.faults.map((f) => f.code);
const withKind = (patch: (k: Playbook["slotKinds"][number]) => void, id = "broll"): Playbook => {
  const pb = structuredClone(base) as Playbook;
  patch(pb.slotKinds.find((k) => k.id === id)!);
  return pb;
};
const rule = (ruleKind: string, blanks: Record<string, unknown>, id = "kn_1"): KnowledgeRecord => ({ id, kind: "rule", title: `rule ${id}`, text: "t", words: [], status: "active", scope: { level: "global" }, binding: { kind: "refusal", ruleKind, blanks }, source: { codes: [] }, createdAt: 1, updatedAt: 1 });

describe("the plan check (pure)", () => {
  it("a plan that follows the rules has no fault", () => {
    expect(run({})).toEqual({ ok: true, faults: [] });
  });
  it("FR-CHK-04: UNKNOWN_SLOT_KIND — a kind the playbook does not have", () => {
    const r = run({ slots: [slot("s1", { kind: "poster" })] });
    expect(codes(r)).toContain("UNKNOWN_SLOT_KIND");
    expect(r.ok).toBe(false);
  });
  it("FR-CHK-04: DUPLICATE_SLOT_ID — two slots share an id", () => {
    const s = good();
    s[1].id = "s1";
    expect(codes(run({ slots: s }))).toContain("DUPLICATE_SLOT_ID");
  });
  it("FR-CHK-04: UNKNOWN_REFERENCE — a slot names a reference the plan does not have", () => {
    const s = good();
    s[0].refs = [{ refId: "ghost", role: "cast" }];
    expect(codes(run({ slots: s }))).toContain("UNKNOWN_REFERENCE");
  });
  it("FR-PLN-02: a wrong role is refused", () => {
    const s = good();
    s[0].refs = [{ refId: "who", role: "cast" }];
    const pb = withKind((k) => (k.roles.accepts = ["product"]));
    const r = run({ slots: s, references: [ref("who")], playbook: pb });
    expect(r.faults.find((f) => f.code === "ROLE_NOT_ACCEPTED")).toMatchObject({ slotId: "s1", detail: { role: "cast", accepts: ["product"] } });
    expect(r.ok).toBe(false);
    expect(codes(run({ slots: s, references: [ref("who")] }))).not.toContain("ROLE_NOT_ACCEPTED"); // the bundled kind accepts cast
  });
  it("FR-CHK-04: ROLE_MISSING — a role the kind requires, and a rule that needs one (product slots only when asked)", () => {
    const needsCast = withKind((k) => (k.roles.requires = ["cast"]));
    expect(codes(run({ playbook: needsCast }))).toContain("ROLE_MISSING");
    const r = rule("slot.requiresRole", { slotKind: "broll", role: "place", when: "product" });
    const s = good();
    expect(codes(run({ slots: s, rules: [r] }))).not.toContain("ROLE_MISSING"); // no product slot: the rule does not apply
    s[2].product = true;
    s[2].refs = [{ refId: "p", role: "product" }];
    const res = run({ slots: s, references: [ref("p", "product")], rules: [r] });
    expect(res.faults.find((f) => f.code === "ROLE_MISSING")).toMatchObject({ slotId: "s3", rule: "kn_1" });
    const always = rule("slot.requiresRole", { slotKind: "broll", role: "place" }, "kn_2");
    expect(run({ rules: [always] }).faults.filter((f) => f.code === "ROLE_MISSING")).toHaveLength(3);
  });
  it("FR-CHK-04: PRODUCT_WITHOUT_REFERENCE — a product shot with no product reference", () => {
    const s = good();
    s[2].product = true;
    expect(codes(run({ slots: s }))).toContain("PRODUCT_WITHOUT_REFERENCE");
    s[2].refs = [{ refId: "p", role: "product" }];
    expect(codes(run({ slots: s, references: [ref("p", "product")] }))).not.toContain("PRODUCT_WITHOUT_REFERENCE");
  });
  it("FR-CHK-04: CHANGE_WITHOUT_END_FRAME — no end prompt, or a kind with no end part", () => {
    const s = good();
    s[0].motion = "change";
    expect(run({ slots: s }).faults.find((f) => f.code === "CHANGE_WITHOUT_END_FRAME")?.message).toContain("no end frame part"); // the bundled kind makes no end frame
    const withEnd = withKind((k) => k.parts.push({ kind: "end", stage: "frames", takes: 2, checks: [], after: [] }));
    expect(run({ slots: s, playbook: withEnd }).faults.find((f) => f.code === "CHANGE_WITHOUT_END_FRAME")?.message).toContain("prompts.end");
    s[0].prompts = { end: "the same mirror, now cracked" };
    expect(codes(run({ slots: s, playbook: withEnd }))).not.toContain("CHANGE_WITHOUT_END_FRAME");
  });
  it("FR-CHK-04: PROMPT_TOO_LONG — over the playbook's limit and over a rule's", () => {
    const s = good();
    s[0].prompts = { frame: Array.from({ length: 61 }, (_, i) => `w${i}`).join(" ") };
    expect(codes(run({ slots: s }))).toContain("PROMPT_TOO_LONG");
    s[0].prompts = { frame: "one two three four five six" };
    expect(codes(run({ slots: s }))).not.toContain("PROMPT_TOO_LONG");
    const r = run({ slots: s, rules: [rule("prompt.maxWords", { n: 5, parts: ["frame"] })] });
    expect(r.faults.find((f) => f.code === "PROMPT_TOO_LONG")).toMatchObject({ rule: "kn_1", detail: { part: "frame", words: 6, max: 5 } });
    expect(codes(run({ slots: s, rules: [rule("prompt.maxWords", { n: 5, parts: ["video"] })] }))).not.toContain("PROMPT_TOO_LONG"); // another part's rule
  });
  it("FR-CHK-04: PROMPT_FORBIDDEN_WORD — whole words, any case, from the playbook and from a rule", () => {
    const s = good();
    s[0].prompts = { frame: "A man talking to camera, secure and calm" };
    expect(codes(run({ slots: s, rules: [rule("prompt.forbids", { words: ["cure"] })] }))).not.toContain("PROMPT_FORBIDDEN_WORD"); // "secure" is not "cure"
    const r = run({ slots: s, rules: [rule("prompt.forbids", { words: ["Talking"] })] });
    expect(r.faults.find((f) => f.code === "PROMPT_FORBIDDEN_WORD")).toMatchObject({ slotId: "s1", rule: "kn_1", detail: { word: "Talking" } });
    const pb = structuredClone(base) as Playbook;
    pb.prompt.forbid = ["calm"];
    expect(run({ slots: s, playbook: pb }).faults.find((f) => f.code === "PROMPT_FORBIDDEN_WORD")?.rule).toBeUndefined();
  });
  it("FR-CHK-04: SCRIPT_MISMATCH — the slots must rebuild each section word for word (case and punctuation do not count)", () => {
    const s = good();
    s[0].words = "your hair, is THINNING!";
    s[1].words = "It isn't your fault.";
    expect(run({ slots: s }).faults.find((f) => f.code === "SCRIPT_MISMATCH")).toMatchObject({ detail: { section: "H1", at: 5, expected: "is not your fault", got: "isnt your fault" } });
    const ok = good();
    ok[0].words = "your hair, is THINNING!";
    expect(run({ slots: ok }).ok).toBe(true);
    const missing = good();
    missing[1].words = "";
    expect(run({ slots: missing }).faults.find((f) => f.code === "SCRIPT_MISMATCH")?.detail).toMatchObject({ section: "H1", at: 4, got: "" });
  });
  it("FR-CHK-04: a section without a timed slot is skipped (a plan may cover some sections)", () => {
    expect(run({ slots: good().slice(0, 2) }).ok).toBe(true); // no body slot at all
    const sheet = [...good(), slot("sh", { kind: "sheet", order: 4, section: "B", words: "something else entirely" })];
    expect(run({ slots: sheet }).ok).toBe(true); // an untimed kind does not count
  });
  it("FR-CHK-04: SAME_IDEA_TWICE is only a warning", () => {
    const s = good();
    s[1].idea = " A  Mirror! ";
    s[0].idea = "a mirror";
    const r = run({ slots: s });
    expect(codes(r)).toEqual(["SAME_IDEA_TWICE"]);
    expect(r.ok).toBe(true);
  });
  it("a rule whose blanks do not parse, or that is not active, is not enforced", () => {
    const s = good();
    s[0].prompts = { frame: "talking" };
    expect(run({ slots: s, rules: [rule("prompt.forbids", { words: [] })] }).ok).toBe(true);
    expect(run({ slots: s, rules: [{ ...rule("prompt.forbids", { words: ["talking"] }), status: "proposed" }] }).ok).toBe(true);
  });
  it("applyOps renumbers after every op and names a missing slot", () => {
    const plan = { slots: good(), references: [] as Reference[] };
    const out = applyOps(plan, [
      { op: "removeSlot", slotId: "s1" },
      { op: "addSlot", slot: { id: "n", section: "H1", kind: "broll", words: "", idea: "", why: "", product: false, refs: [], prompts: {}, models: {} }, after: "s2" },
      { op: "moveSlot", slotId: "s3", toIndex: 0 },
      { op: "setSlot", slotId: "s2", fields: { idea: "x", motion: "move" } },
      { op: "setReference", ref: ref("a") },
      { op: "setReference", ref: { ...ref("a"), name: "A2" } },
    ]);
    expect(out.slots.map((s) => [s.id, s.order])).toEqual([["s3", 1], ["s2", 2], ["n", 3]]);
    expect(out.slots[1]).toMatchObject({ idea: "x", motion: "move", words: "It is not your fault." });
    expect(out.references).toEqual([{ ...ref("a"), name: "A2" }]);
    expect(plan.slots).toHaveLength(3); // the input is untouched
    expect(() => applyOps(plan, [{ op: "removeSlot", slotId: "zz" }])).toThrow(/no slot/);
  });
});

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
  return { bus, host };
}

let seq = 0;
/** a plan stored BEFORE the plugin's repo reads (it caches per session); `confirmed` = a person confirmed the script */
async function setup(o: { confirmed?: boolean; readOnly?: boolean; withKnowledge?: boolean } = {}) {
  resetUi();
  resetSurfaces();
  resetHistoryProviders();
  resetPlanHistory();
  const planId = `plan_t${++seq}`;
  const at = Date.now();
  const plan: Plan = PlanSchema.parse({
    schema: "plan/1",
    id: planId,
    projectId: "proj_1",
    title: "T",
    category: base.category,
    playbook: { id: base.id, version: base.version, frozen: structuredClone(base) },
    readOnly: o.readOnly ?? false,
    source: { kind: "new", at },
    script: { ...parseScriptText(TEXT, "brief.txt"), ...(o.confirmed === false ? {} : { confirmedAt: at }) },
    gates: { brief: { state: o.confirmed === false ? "waiting" : "passed" } },
    createdAt: at,
    updatedAt: at,
  });
  await createPlanRepo({ open: () => openPluginDatabase(PRODUCTION_DB, PRODUCTION_DB_SCHEMA), emit: () => {}, warn: () => {} }).putPlan(plan);
  const h = makeHost();
  if (o.withKnowledge !== false) h.host.register(knowledge.manifest, knowledge.activate, { trust: "core", origin: "bundled" });
  h.host.register(production.manifest, production.activate, { trust: "core", origin: "bundled" });
  await h.host.activateAll();
  const agent = (name: string, params: unknown) => h.bus.dispatch(name, params, { source: "agent" });
  const ok = async <T>(name: string, params: unknown): Promise<T> => {
    const r = await agent(name, params);
    if (!r.ok) throw new Error(`${name} failed: ${JSON.stringify(r.error)}`);
    return r.value as T;
  };
  const stored = async () => (await ok<{ plan: Plan }>("plan.get", { planId })).plan;
  return { ...h, planId, agent, ok, stored };
}
type Outcome = { ok: boolean; faults: { code: string; slotId?: string }[]; stored: boolean };

describe("plan.propose, plan.validate, plan.patch", () => {
  it("FR-PLN-03: a valid proposal is stored whole", async () => {
    const t = await setup();
    const out = await t.ok<Outcome>("plan.propose", { planId: t.planId, slots: good(), references: [ref("who")] });
    expect(out).toEqual({ ok: true, faults: [], stored: true });
    const plan = await t.stored();
    expect(plan.slots.map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(plan.references.map((r) => r.id)).toEqual(["who"]);
    expect(plan.rev).toBeGreaterThan(1);
    expect(await t.ok("plan.validate", { planId: t.planId })).toEqual({ ok: true, faults: [] });
  });

  it("FR-PLN-03: an invalid proposal is not stored and answers every fault", async () => {
    const t = await setup();
    const bad = good();
    bad[0].kind = "poster";
    bad[1].words = "something else";
    bad[2].product = true;
    const out = await t.ok<Outcome>("plan.propose", { planId: t.planId, slots: bad });
    expect(out.ok).toBe(false);
    expect(out.stored).toBe(false);
    expect(out.faults.map((f) => f.code).sort()).toEqual(["PRODUCT_WITHOUT_REFERENCE", "SCRIPT_MISMATCH", "UNKNOWN_SLOT_KIND"]);
    expect((await t.stored()).slots).toEqual([]); // nothing changed
  });

  it("FR-PLN-03: warnings never block, and the missing knowledge plugin is a warning, not a refusal", async () => {
    const t = await setup({ withKnowledge: false });
    const s = good();
    s[1].idea = s[0].idea;
    const out = await t.ok<Outcome>("plan.propose", { planId: t.planId, slots: s });
    expect(out.stored).toBe(true);
    expect(out.ok).toBe(true);
    expect(out.faults.map((f) => f.code).sort()).toEqual(["KNOWLEDGE_OFF", "SAME_IDEA_TWICE"]);
  });

  it("FR-CHK-04: an active rule from the knowledge plugin is enforced; a proposed one is not", async () => {
    const t = await setup();
    const id = (await t.ok<{ id: string }>("knowledge.propose", { kind: "rule", title: "No talking", text: "Nobody talks in a b-roll.", scope: { level: "global" }, binding: { kind: "refusal", ruleKind: "prompt.forbids", blanks: { words: ["talking"] } } })).id;
    const s = good();
    s[0].prompts = { frame: "a man talking" };
    expect((await t.ok<Outcome>("plan.validate", { planId: t.planId })).ok).toBe(true);
    expect((await t.ok<Outcome>("plan.propose", { planId: t.planId, slots: s })).stored).toBe(true); // still only proposed
    expect((await t.bus.dispatch("knowledge.accept", { ids: [id] }, { source: "ui" })).ok).toBe(true);
    const v = await t.ok<Outcome>("plan.validate", { planId: t.planId });
    expect(v.faults.map((f) => f.code)).toEqual(["PROMPT_FORBIDDEN_WORD"]);
    expect((await t.ok<Outcome>("plan.patch", { planId: t.planId, ops: [{ op: "setSlot", slotId: "s2", fields: { idea: "other" } }] })).stored).toBe(false);
  });

  it("FR-BRF-03: a proposal waits for the confirmed script", async () => {
    const t = await setup({ confirmed: false });
    for (const [name, params] of [["plan.propose", { planId: t.planId, slots: good() }], ["plan.patch", { planId: t.planId, ops: [{ op: "removeReference", refId: "x" }] }]] as const) {
      const r = await t.agent(name, params);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("NOT_READY");
        expect(r.error.message).toBe('Waiting for a person to confirm the script: brief.txt — "Hook 1:"');
      }
    }
    expect((await t.agent("plan.validate", { planId: t.planId })).ok).toBe(true); // reading is allowed
  });

  it("FR-PLN-03: a read-only import is refused", async () => {
    const t = await setup({ readOnly: true });
    const r = await t.agent("plan.propose", { planId: t.planId, slots: good() });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ code: "REJECTED", message: "This plan is a read-only import." });
    expect((await t.agent("plan.patch", { planId: t.planId, ops: [{ op: "removeSlot", slotId: "s1" }] })).ok).toBe(false);
  });

  it("undo restores the plan before a patch", async () => {
    const t = await setup();
    await t.ok("plan.propose", { planId: t.planId, slots: good(), references: [ref("who")] });
    const patched = await t.ok<Outcome>("plan.patch", { planId: t.planId, ops: [{ op: "setSlot", slotId: "s1", fields: { idea: "a window" } }, { op: "removeReference", refId: "who" }, { op: "moveSlot", slotId: "s3", toIndex: 0 }] });
    expect(patched.stored).toBe(true);
    expect((await t.stored()).slots[0].id).toBe("s3");
    const provider = listHistoryProviders().find((p) => p.id === "plan")!;
    expect(provider.views).toEqual(["storyboard"]);
    expect(provider.canUndo()).toBe(true);
    expect(provider.undo({ source: "keyboard" })).toBe(true); // a person's Ctrl+Z (an ask without a person's source is FORBIDDEN)
    await new Promise((r) => setTimeout(r, 20));
    const back = await t.stored();
    expect(back.slots.map((s) => [s.id, s.idea])).toEqual([["s1", "a mirror"], ["s2", "a shrug"], ["s3", "a bottle"]]);
    expect(back.references.map((r) => r.id)).toEqual(["who"]);
    expect(provider.canRedo()).toBe(true);
    expect(provider.redo({ source: "ui" })).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect((await t.stored()).slots[0].id).toBe("s3");
  });

  it("a patch that names a slot the plan does not have is a BAD_PARAMS, and an invalid patch changes nothing", async () => {
    const t = await setup();
    await t.ok("plan.propose", { planId: t.planId, slots: good() });
    const r = await t.agent("plan.patch", { planId: t.planId, ops: [{ op: "removeSlot", slotId: "zz" }] });
    expect(r.ok).toBe(false);
    const bad = await t.ok<Outcome>("plan.patch", { planId: t.planId, ops: [{ op: "setSlot", slotId: "s1", fields: { words: "nope" } }] });
    expect(bad).toMatchObject({ ok: false, stored: false });
    expect((await t.stored()).slots[0].words).toBe("Your hair is thinning.");
  });
});
