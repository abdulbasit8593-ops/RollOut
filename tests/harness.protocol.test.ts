/**
 * The harness protocol (src/kernel/protocol/harness.ts): the plan of record's
 * shapes round-trip through their schemas (FR-PLN-01), a take keeps what made
 * it (FR-GEN-07, the data half), a slot kind accepts only the roles it
 * declares (FR-PLN-02, the data half), and every rule kind parses an example
 * of its own blanks.
 */
import { describe, expect, it } from "vitest";
import {
  MarkSchema,
  PlanSchema,
  PlaybookSchema,
  RULE_KINDS,
  SlotRefSchema,
  TakeSchema,
  acceptsRole,
  partSpecOf,
  slotKindOf,
  type RuleKindId,
} from "../src/kernel/protocol/harness";

const PLAYBOOK = PlaybookSchema.parse({
  schema: "playbook/1",
  id: "test-ad",
  version: 1,
  label: "A test ad",
  category: "test",
  stages: [
    { id: "brief", label: "Brief" },
    { id: "frames", label: "Start frames" },
    { id: "videos", label: "Videos" },
  ],
  groups: [
    { id: "brolls", label: "B-rolls" },
    { id: "lines", label: "Avatar lines" },
  ],
  slotKinds: [
    {
      id: "broll",
      label: "B-roll",
      group: "brolls",
      parts: [
        { kind: "frame", stage: "frames" },
        { kind: "video", stage: "videos", takes: 1, checks: ["startFrame"], after: ["frame"] },
      ],
      roles: { accepts: ["cast", "product", "place"] },
    },
    { id: "line", label: "Avatar line", group: "lines", parts: [{ kind: "line", stage: "videos", takes: 1 }], roles: { accepts: ["cast"], requires: ["master"] }, silent: false },
  ],
});

/** JSON out and back in: what IndexedDB and the agent gateway do to a record */
const wire = <T>(x: T): unknown => JSON.parse(JSON.stringify(x));

describe("the harness protocol", () => {
  it("FR-PLN-01: a plan, a take and a mark round-trip through their schemas", () => {
    const plan = PlanSchema.parse({
      schema: "plan/1",
      id: "plan_1",
      projectId: "proj_1",
      title: "Ad 1",
      category: "test",
      playbook: { id: PLAYBOOK.id, version: PLAYBOOK.version, frozen: PLAYBOOK },
      source: { kind: "new", at: 1 },
      script: {
        source: "script.txt",
        firstLine: "Hook 1",
        sections: [{ id: "H1", label: "Hook 1", kind: "hook" }],
        lines: [{ id: "H1-L01", section: "H1", text: "Your hair is thinning." }],
      },
      references: [{ id: "ref_1", name: "Product_wide", role: "product", handle: { src: "file", path: "c:/refs/product.png" } }],
      slots: [{ id: "B-001", section: "H1", kind: "broll", order: 1, words: "Your hair is thinning.", refs: [{ refId: "ref_1", role: "product" }], prompts: { frame: "close on the bottle" } }],
      gates: { brief: { state: "waiting" } },
      createdAt: 1,
      updatedAt: 2,
    });
    expect(PlanSchema.parse(wire(plan))).toEqual(plan);
    // the defaults a new plan gets, so a stored plan never misses a field
    expect(plan).toMatchObject({ readOnly: false, archived: false, rev: 0, trust: {}, canvases: {} });
    expect(plan.slots[0]).toMatchObject({ idea: "", why: "", product: false, models: {} });

    const take = TakeSchema.parse({ id: "take_1", planId: "plan_1", slotId: "B-001", part: "frame", n: 1, kind: "image", status: "arrived", source: "upload", createdAt: 3 });
    expect(TakeSchema.parse(wire(take))).toEqual(take);
    expect(take).toMatchObject({ settings: {}, refsUsed: [] });

    const mark = MarkSchema.parse({ id: "mark_1", planId: "plan_1", slotId: "B-001", part: "frame", takeId: "take_1", kind: "approve", by: "person", note: "good light", at: 4, stage: "frames" });
    expect(MarkSchema.parse(wire(mark))).toEqual(mark);

    // the schemas refuse what is not the plan of record
    expect(PlanSchema.safeParse({ ...plan, schema: "plan/2" }).success).toBe(false);
    expect(PlanSchema.safeParse({ ...plan, slots: [{ id: "B-002", section: "H1", order: 2 }] }).success).toBe(false); // a slot without its kind
    expect(MarkSchema.safeParse({ ...mark, kind: "maybe" }).success).toBe(false);
    expect(MarkSchema.safeParse({ ...mark, by: "robot" }).success).toBe(false);
  });

  it("FR-PLN-01: a take keeps prompt, model, settings, references, cost and run", () => {
    const take = TakeSchema.parse({
      id: "take_2",
      planId: "plan_1",
      slotId: "B-001",
      part: "video",
      n: 2,
      kind: "video",
      status: "arrived",
      handle: { src: "blob", key: "genvid:take_2" },
      diskPath: "c:/appdata/production/take_2.mp4",
      prompt: "The device presses once on the top of the head.",
      model: "video-fast",
      settings: { seconds: 4, aspect: "9:16", quantity: 1 },
      refsUsed: ["ref_1", "take_1"],
      cost: { amount: 10, unit: "credits" },
      runId: "run_1",
      requestKey: "req_1",
      provider: { id: "replay", mediaId: "m_1" },
      source: "provider",
      width: 720,
      height: 1280,
      durationSec: 4,
      createdAt: 5,
    });
    expect(take).toMatchObject({
      prompt: "The device presses once on the top of the head.",
      model: "video-fast",
      settings: { seconds: 4, aspect: "9:16", quantity: 1 },
      refsUsed: ["ref_1", "take_1"],
      cost: { amount: 10, unit: "credits", simulated: false },
      runId: "run_1",
      requestKey: "req_1",
      provider: { id: "replay", mediaId: "m_1" },
    });
    expect(TakeSchema.parse(wire(take))).toEqual(take); // nothing that made it is lost on the way to the store
    expect(TakeSchema.parse({ ...take, cost: { amount: null, unit: "credits", simulated: true } }).cost).toEqual({ amount: null, unit: "credits", simulated: true }); // an unknown price stays null
    expect(TakeSchema.safeParse({ ...take, cost: { amount: 1, unit: "dollars" } }).success).toBe(false);
  });

  it("FR-PLN-02: a slot kind accepts only the roles it declares", () => {
    const broll = slotKindOf(PLAYBOOK, "broll")!;
    const line = slotKindOf(PLAYBOOK, "line")!;
    for (const role of ["cast", "product", "place"] as const) expect(acceptsRole(broll, role), role).toBe(true);
    expect(acceptsRole(broll, "master")).toBe(false);
    expect(acceptsRole(broll, "style")).toBe(false);
    expect(acceptsRole(line, "master")).toBe(true); // a required role is an accepted role
    expect(acceptsRole(line, "cast")).toBe(true);
    expect(acceptsRole(line, "product")).toBe(false);
    expect(slotKindOf(PLAYBOOK, "nope")).toBeUndefined();
    expect(partSpecOf(PLAYBOOK, "broll", "video")).toMatchObject({ stage: "videos", takes: 1, checks: ["startFrame"], after: ["frame"] });
    expect(partSpecOf(PLAYBOOK, "broll", "frame")).toMatchObject({ takes: 2, checks: [], after: [] }); // the defaults
    expect(partSpecOf(PLAYBOOK, "broll", "line")).toBeUndefined();
    expect(SlotRefSchema.safeParse({ refId: "ref_1", role: "villain" }).success).toBe(false); // a role outside the five is refused
  });

  it("every RULE_KINDS entry parses its own example blanks", () => {
    // typed as the full record: a new rule kind without an example does not compile
    const EXAMPLES: Record<RuleKindId, unknown> = {
      "prompt.forbids": { words: ["talking", "speaks"], parts: ["video"] },
      "prompt.maxWords": { n: 60 },
      "slot.requiresRole": { slotKind: "broll", role: "product", when: "product" },
      "part.requiresApproved": { part: "video", before: "frame" },
      "setting.equals": { setting: "aspect", value: "9:16" },
      "number.max": { metric: "words", limit: 60 },
    };
    for (const [id, kind] of Object.entries(RULE_KINDS)) {
      expect(kind.label.length, id).toBeGreaterThan(10);
      const r = kind.blanks.safeParse(EXAMPLES[id as RuleKindId]);
      expect(r.success, `${id}: ${r.success ? "" : r.error.message}`).toBe(true);
    }
    expect(Object.keys(EXAMPLES).sort()).toEqual(Object.keys(RULE_KINDS).sort());
    // blanks are code: an empty or wrong blank is refused
    expect(RULE_KINDS["prompt.forbids"].blanks.safeParse({ words: [] }).success).toBe(false);
    expect(RULE_KINDS["slot.requiresRole"].blanks.safeParse({ slotKind: "broll", role: "villain" }).success).toBe(false);
    expect(RULE_KINDS["slot.requiresRole"].blanks.parse({ slotKind: "broll", role: "cast" })).toEqual({ slotKind: "broll", role: "cast", when: "always" });
  });
});
