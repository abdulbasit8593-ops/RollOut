/**
 * The compact views the list commands answer with: a plan's summary
 * (`plan.list`) and a playbook's summary (`plan.playbooks`). The whole
 * record is one `plan.get` away; a summary carries what a person or an agent
 * needs to choose one — names, the pinned playbook version, counts, whether
 * the script is confirmed — and nothing that grows with the ad.
 */
import { z } from "zod";
import { PartKindSchema, type Plan, type Playbook } from "../../kernel/protocol/harness";
import { playbookOrigin } from "./playbooks";

export const PlanSummarySchema = z.object({
  id: z.string().describe("the plan id — plan.get takes it"),
  title: z.string().describe("the ad's working title"),
  brand: z.string().optional().describe("the brand, when the plan names one"),
  category: z.string().describe("the ad category, from the playbook"),
  playbook: z.object({ id: z.string(), version: z.number().int(), label: z.string() }).describe("the playbook version this plan is pinned to"),
  provider: z.string().optional().describe("the generation provider id this plan uses, when it names one"),
  readOnly: z.boolean().describe("true = an imported kit: it is read, never changed"),
  archived: z.boolean().describe("true = hidden from plan.list unless includeArchived; nothing is deleted"),
  source: z.enum(["kit", "new"]).describe("kit = imported from a finished kit folder; new = made in the app"),
  script: z
    .object({
      source: z.string().describe("where the script came from"),
      firstLine: z.string().describe("its first non-empty line"),
      confirmed: z.boolean().describe("a person confirmed this is the script (the brief gate passed)"),
    })
    .describe("the script the plan starts from"),
  slots: z.number().int().describe("how many slots the plan has"),
  references: z.number().int().describe("how many references the plan has"),
  createdAt: z.number().describe("when the plan was made (ms since 1970)"),
  updatedAt: z.number().describe("when the plan record last changed (ms since 1970)"),
  rev: z.number().int().describe("how many times the plan record was written"),
});
export type PlanSummary = z.infer<typeof PlanSummarySchema>;

export function planSummary(p: Plan): PlanSummary {
  return {
    id: p.id,
    title: p.title,
    ...(p.brand !== undefined ? { brand: p.brand } : {}),
    category: p.category,
    playbook: { id: p.playbook.id, version: p.playbook.version, label: p.playbook.frozen.label },
    ...(p.provider !== undefined ? { provider: p.provider } : {}),
    readOnly: p.readOnly,
    archived: p.archived,
    source: p.source.kind,
    script: { source: p.script.source, firstLine: p.script.firstLine, confirmed: p.script.confirmedAt !== undefined },
    slots: p.slots.length,
    references: p.references.length,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    rev: p.rev,
  };
}

export const PlaybookSummarySchema = z.object({
  id: z.string().describe("the playbook id — plan.create takes it as playbookId"),
  version: z.number().int().describe("this version's number"),
  latest: z.boolean().describe("the newest version of this id — what plan.create pins when it names no version"),
  label: z.string().describe("the human name"),
  category: z.string().describe("the ad category this playbook makes"),
  description: z.string().describe("what the playbook makes, in a sentence or two"),
  origin: z.enum(["bundled", "registered"]).describe("bundled = ships with the app; registered = added at run time (the user's playbooks folder)"),
  stages: z.array(z.object({ id: z.string(), label: z.string(), gate: z.boolean() })).describe("the stages in order; gate = the work stops there until a person passes it"),
  groups: z.array(z.object({ id: z.string(), label: z.string() })).describe("the Storyboard groups"),
  slotKinds: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        group: z.string(),
        parts: z.array(PartKindSchema).describe("what is made for a slot of this kind, in order"),
        silent: z.boolean(),
        timed: z.boolean(),
      }),
    )
    .describe("the kinds of slot a plan on this playbook has (plan.get shows the whole playbook, roles and checks included)"),
});
export type PlaybookSummary = z.infer<typeof PlaybookSummarySchema>;

export function playbookSummary(p: Playbook, latest: boolean): PlaybookSummary {
  return {
    id: p.id,
    version: p.version,
    latest,
    label: p.label,
    category: p.category,
    description: p.description,
    origin: playbookOrigin(p),
    stages: p.stages.map((s) => ({ id: s.id, label: s.label, gate: s.gate })),
    groups: p.groups.map((g) => ({ id: g.id, label: g.label })),
    slotKinds: p.slotKinds.map((k) => ({ id: k.id, label: k.label, group: k.group, parts: k.parts.map((x) => x.kind), silent: k.silent, timed: k.timed })),
  };
}
