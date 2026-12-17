/**
 * Plans as data an agent proposes (FR-PLN-03): `plan.propose` hands over a
 * whole set of slots (and references), `plan.patch` changes it with small
 * ops, `plan.validate` checks what is stored. The check (`validate.ts`)
 * answers EVERY fault; a proposal is stored WHOLE or not at all, and only
 * when no blocking fault is left. The active rules come from
 * `knowledge.rulesFor`; when that command is not there the playbook alone is
 * checked and a `KNOWLEDGE_OFF` warning says so.
 *
 * Refusals, before any check: a read-only import (`REJECTED`) and a script a
 * person has not confirmed yet (`NOT_READY`, C7). Stored edits are undoable
 * through the "plan" history provider (planHistory.ts).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { KnowledgeRecordSchema, ReferenceSchema, SlotSchema, type KnowledgeRecord, type Plan } from "../../kernel/protocol/harness";
import { manifest } from "./manifest";
import { applyOps, PlanOpSchema, renumberSlots, type PlanOp } from "./planOps";
import { armPlanHistory, recordPlanEdit, snapshotOf } from "./planHistory";
import type { PlanRepo } from "./repo";
import { FAULT_CODES, isBlocking, validatePlan, type Fault } from "./validate";

const FaultSchema = z.object({
  code: z.enum(FAULT_CODES).describe("what is wrong"),
  slotId: z.string().optional().describe("the slot it is about"),
  message: z.string().describe("the fault in plain words"),
  rule: z.string().optional().describe("the knowledge rule that raised it"),
  detail: z.unknown().optional().describe("facts for a program: the section and word where a script differs, the word a rule forbids, …"),
});
const OutcomeSchema = z.object({
  ok: z.boolean().describe("true when no blocking fault is left; warnings do not count"),
  faults: z.array(FaultSchema).describe("EVERY fault found, blocking ones and warnings"),
  stored: z.boolean().describe("true when the proposal was stored; false when a fault stopped it (nothing was changed)"),
});

export function registerPlanEditCommands(ctx: PluginContext, repo: PlanRepo): () => void {
  const planOf = async (planId: string): Promise<Plan> => {
    const plan = await repo.getPlan(planId);
    if (!plan) throw new KernelError("NOT_FOUND", `No plan "${planId}".`, "plan.list lists the plans of the open project.");
    return plan;
  };

  /** read-only first, then the script gate (C7) */
  const refuseIfLocked = (plan: Plan): void => {
    if (plan.readOnly) throw new KernelError("REJECTED", "This plan is a read-only import.", "A plan imported from a finished kit never changes. Start a new plan (plan.create) to make something new.");
    if (plan.script.confirmedAt === undefined) {
      throw new KernelError("NOT_READY", `Waiting for a person to confirm the script: ${plan.script.source} — "${plan.script.firstLine}"`, "A person confirms the script in the app (plan.confirmScript is theirs); until then nothing can be proposed.");
    }
  };

  /** the active rules for this plan, or null when the knowledge plugin is off */
  const rulesOf = async (plan: Plan): Promise<KnowledgeRecord[] | null> => {
    if (!ctx.commands.has("knowledge.rulesFor")) return null;
    const r = await ctx.commands.dispatch("knowledge.rulesFor", {
      project: plan.projectId,
      ...(plan.brand !== undefined ? { brand: plan.brand } : {}),
      category: plan.category,
      ...(plan.provider !== undefined ? { provider: plan.provider } : {}),
    });
    if (!r.ok) return null;
    const rules = (r.value as { rules?: unknown } | undefined)?.rules;
    const parsed = z.array(KnowledgeRecordSchema).safeParse(rules);
    return parsed.success ? parsed.data : null;
  };

  const knowledgeOff: Fault = { code: "KNOWLEDGE_OFF", message: "The knowledge plugin is off, so the plan was checked against the playbook alone. The rules a person set were not applied." };

  const judge = (plan: Plan, slots: Plan["slots"], references: Plan["references"], rules: KnowledgeRecord[] | null) => {
    const { faults } = validatePlan({ script: plan.script, references, slots, playbook: plan.playbook.frozen, rules: rules ?? [] });
    const all = rules === null ? [...faults, knowledgeOff] : faults;
    return { ok: !all.some(isBlocking), faults: all };
  };

  /** check, and store only when valid — all inside the repo's write lane, against the plan as it is NOW */
  const checkAndStore = async (planId: string, build: (plan: Plan) => { slots: Plan["slots"]; references: Plan["references"] }) => {
    const first = await planOf(planId);
    refuseIfLocked(first);
    const rules = await rulesOf(first);
    let outcome: { ok: boolean; faults: Fault[]; stored: boolean } = { ok: false, faults: [], stored: false };
    await repo.updatePlan(planId, (plan) => {
      refuseIfLocked(plan);
      const next = build(plan);
      const slots = renumberSlots(next.slots);
      const verdict = judge(plan, slots, next.references, rules);
      if (!verdict.ok) {
        outcome = { ...verdict, stored: false };
        return null;
      }
      const before = snapshotOf(plan);
      const after = snapshotOf({ slots, references: next.references });
      recordPlanEdit(planId, before, after);
      outcome = { ...verdict, stored: true };
      return { ...plan, slots, references: next.references };
    });
    return outcome;
  };

  ctx.commands.register(
    {
      name: "plan.propose",
      title: "Propose slots",
      description: "Hand over the whole set of slots (and optionally the references) for a plan, as data. Every rule is checked first — roles, product references, end frames, prompt length and forbidden words, and that the slots rebuild the script word for word — and ALL faults are answered at once. The proposal is stored WHOLE only when no blocking fault is left; otherwise nothing changes. It replaces the plan's slots. Waits for a person to confirm the script.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        slots: z.array(SlotSchema).describe("every slot of the plan, in order; each names a slot kind of the plan's playbook and the script words it covers"),
        references: z.array(ReferenceSchema).optional().describe("the plan's references (cast, product, place, style, master); omit to keep the ones it has"),
      }),
      result: OutcomeSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ planId, slots, references }) => checkAndStore(planId, (plan) => ({ slots, references: references ?? plan.references })),
  );

  ctx.commands.register(
    {
      name: "plan.patch",
      title: "Patch a plan",
      description: "Change a plan's slots or references with small ops: setSlot (change some fields), addSlot (optionally after a slot), removeSlot, moveSlot (to an index), setReference (add or replace), removeReference. The result is checked like a proposal and stored only when valid. One call is one undo step (Ctrl+Z in the Storyboard). Waits for a person to confirm the script.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        ops: z.array(PlanOpSchema).min(1).describe("the changes, applied in order"),
      }),
      result: OutcomeSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ planId, ops }) => checkAndStore(planId, (plan) => applyOps(plan, ops as PlanOp[])),
  );

  ctx.commands.register(
    {
      name: "plan.validate",
      title: "Check a plan",
      description: "Check the stored slots and references of a plan against its playbook and the active rules, and answer every fault: unknown kinds, wrong or missing roles, a product shot without a product reference, a change without an end frame, prompts that are too long or hold a forbidden word, and slots that do not rebuild the script word for word. Changes nothing.",
      params: z.object({ planId: z.string().min(1).describe("the plan id (plan.list)") }),
      result: z.object({ ok: z.boolean().describe("true when no blocking fault is found"), faults: z.array(FaultSchema).describe("every fault found, blocking ones and warnings") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId }) => {
      const plan = await planOf(planId);
      return judge(plan, plan.slots, plan.references, await rulesOf(plan));
    },
  );

  const view = manifest.contributes.tabs![0].id;
  return armPlanHistory(repo, view, (text, detail) => ctx.log.warn(text, detail instanceof Error ? detail.message : detail === undefined ? undefined : String(detail)));
}
