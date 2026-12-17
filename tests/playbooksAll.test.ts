/**
 * Playbooks for every ad category (FR-PLN-07): every shipped playbook parses, and a plan that has one slot of
 * every kind of ITS playbook draws its rows, its canvas (a generator for every part it declares) and validates
 * clean — the production plugin reads the frozen playbook, never a slot kind id. The project categories a
 * person may open come from the playbooks through the category seam.
 */
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { PART_KINDS, PlanSchema, type Playbook } from "../src/kernel/protocol/harness";
import { bundledPlaybooks, playbookFaults, playbookProjectCategories } from "../src/plugins/production/playbooks";
import { buildSectionGraph, drawnSections } from "../src/plugins/production/canvas/build";
import { rowsOf } from "../src/plugins/production/ui/derive";
import { validatePlan } from "../src/plugins/production/validate";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import { enabledCategories, setPlaybookCategories } from "../src/projects/categorySource";
import { PROJECT_CATEGORIES } from "../src/projects/types";

const PICTURE = ["image", "frame", "end"];
const MOTION = ["video", "line"];
const AT = 1_700_000_000_000;

function planOf(pb: Playbook) {
  const words = ["one", "two", "three", "four", "five", "six"];
  const timed = pb.slotKinds.filter((k) => k.timed);
  const slots = pb.slotKinds.map((k, i) => {
    const t = timed.indexOf(k);
    return {
      id: `S-${k.id}`,
      section: t >= 0 ? "B" : "other",
      kind: k.id,
      order: i,
      words: t >= 0 ? words[t] : "",
      idea: `idea of ${k.id}`,
      refs: k.roles.accepts.includes("cast") ? [{ refId: "R1", role: "cast" }] : [],
      prompts: Object.fromEntries(k.parts.filter((p) => p.kind !== "extra").map((p) => [p.kind, `a short ${p.kind} prompt`])),
    };
  });
  return PlanSchema.parse({
    schema: "plan/1",
    id: `plan_${pb.id}`,
    projectId: "proj_t",
    title: "Test ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    source: { kind: "new", at: AT },
    script: {
      source: "brief.txt",
      firstLine: "one",
      confirmedAt: AT,
      sections: [{ id: "B", label: "Body", kind: "body" }, { id: "other", label: "Other", kind: "other" }],
      lines: [{ id: "B-L01", section: "B", text: timed.map((_, i) => words[i]).join(" ") }],
    },
    references: [{ id: "R1", name: "@Host", role: "cast", handle: { src: "blob", key: "ref:host" } }],
    slots,
    gates: { brief: { state: "passed", at: AT } },
    createdAt: AT,
    updatedAt: AT,
  });
}

describe("every shipped playbook", () => {
  it("FR-PLN-07: every shipped playbook draws its own sections and parts", () => {
    const all = bundledPlaybooks();
    expect(all.map((p) => p.id)).toEqual(["broll-voiceover", "avatar-broll", "avatar-broll", "animation", "drama", "revision"]);
    for (const pb of all) {
      expect(playbookFaults(pb), pb.id).toEqual([]);
      for (const k of pb.slotKinds) for (const p of k.parts) expect(PART_KINDS).toContain(p.kind);
      const plan = planOf(pb);

      // rows: one per slot, grouped by the playbook's groups
      const groups = rowsOf(plan, [], [], null, "all", "");
      expect(groups.flatMap((g) => g.rows).map((r) => r.slot.id).sort(), pb.id).toEqual(plan.slots.map((s) => s.id).sort());
      for (const g of groups) expect(pb.groups.map((x) => x.id), pb.id).toContain(g.id);
      for (const r of groups.flatMap((g) => g.rows)) expect(r.timed, `${pb.id} ${r.slot.id}`).toBe(pb.slotKinds.find((k) => k.id === r.slot.kind)!.timed);

      // canvas: a generator for every picture part and every motion part the drawn kinds declare
      const types = new Set<string>();
      for (const s of drawnSections(plan)) for (const n of buildSectionGraph({ plan, takes: [], marks: [], section: s.id }).nodes) types.add(String(n.type));
      for (const k of pb.slotKinds) {
        if (k.parts.some((p) => PICTURE.includes(p.kind))) expect(types.has(generatorTypeId("image")!), `${pb.id}.${k.id} image`).toBe(true);
        if (k.parts.some((p) => MOTION.includes(p.kind))) expect(types.has(generatorTypeId("video")!), `${pb.id}.${k.id} video`).toBe(true);
      }

      // the plan is clean
      const v = validatePlan({ script: plan.script, references: plan.references, slots: plan.slots, playbook: pb, rules: [] });
      expect(v.faults.filter((f) => f.code !== "KNOWLEDGE_OFF" && f.code !== "SAME_IDEA_TWICE"), pb.id).toEqual([]);
    }
  });

  it("FR-PLN-07: the project categories come from the playbooks", () => {
    const names = playbookProjectCategories();
    expect(names).toEqual(expect.arrayContaining(["Ai UGC", "Ai Podcast", "Claymation", "2d Animation", "Skeleton", "Talking Objects", "Zack D Films", "Ai Singing", "VSL"]));
    for (const n of names) expect(PROJECT_CATEGORIES as readonly string[]).toContain(n);
    expect(enabledCategories().has("VSL")).toBe(false); // the seam is empty until the plugin fills it
    const off = setPlaybookCategories(names);
    expect(enabledCategories().has("VSL")).toBe(true);
    expect(enabledCategories().has("Claymation")).toBe(true);
    expect(enabledCategories().has("Ai UGC")).toBe(true);
    off();
    expect(enabledCategories().has("VSL")).toBe(false);
    expect(enabledCategories().has("Ai UGC")).toBe(true);
  });
});
