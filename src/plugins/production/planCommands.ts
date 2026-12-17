/**
 * Plans as data an agent proposes (FR-PLN-03): `plan.propose` hands over a
 * whole set of slots (and references), `plan.patch` changes it with small
 * ops, `plan.validate` checks what is stored. The check (`validate.ts`)
 * answers EVERY fault; a proposal is stored WHOLE or not at all, and only
 * when no blocking fault is left. The active rules come from
 * `knowledge.rulesFor`; when that command is not there the playbook alone is
 * checked and a `KNOWLEDGE_OFF` warning says so.
 *
 * Refusals, before any check: a plan of another project (`NOT_FOUND`), a
 * read-only import (`REJECTED`) and a script a person has not confirmed yet
 * (`NOT_READY`, C7). Stored edits are undoable through the "plan" history
 * provider (planHistory.ts).
 *
 * A person's yes holds against an agent (any source but ui / keyboard):
 *   - an agent may not remove a slot a person approved work on (some part's
 *     latest decision is a person's approval), nor change its kind, prompts,
 *     models or words — FORBIDDEN, nothing stored;
 *   - an agent's stored change after a person passed the plan gate puts that
 *     gate back to waiting (requested by the agent): the person looks at the
 *     plan again before anything more is made.
 *
 * A change to a slot ANOTHER agent session claimed is BUSY (claims.ts); a
 * person is never blocked. The app's own flags (a slot's `needsPerson`, a
 * reference's `faulty`) are carried over, never set or cleared by an edit
 * (`carryAppFlags`). After the check, every fault that names a knowledge rule
 * is counted as that rule FIRING (`noteRulesFired`, ruleCounts.ts);
 * `plan.validate` is a read and counts nothing.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import type { CommandSource } from "../../kernel/protocol/commands";
import { KnowledgeRecordSchema, ReferenceSchema, SlotSchema, type KnowledgeRecord, type Mark, type Plan, type Slot } from "../../kernel/protocol/harness";
import { manifest } from "./manifest";
import { applyOps, carryAppFlags, changedSlotIds, PlanOpSchema, renumberSlots, type PlanOp } from "./planOps";
import { armPlanHistory, recordPlanEdit, snapshotOf } from "./planHistory";
import { openProjectOf, planOf as planInProject } from "./planOf";
import type { PlanRepo } from "./repo";
import { PLAN_STAGE, latestStateMark } from "./stages";
import { FAULT_CODES, isBlocking, validatePlan, type Fault } from "./validate";
import { checkClaims } from "./claims";
import { noteRulesFired } from "./ruleCounts";
import type { AgentCall } from "../../kernel/protocol/agentRoles";

const isPerson = (source: CommandSource): boolean => source === "ui" || source === "keyboard";
/** the refusal for an agent that would remove or rewrite a slot a person approved work on */
export const APPROVED_WORK_MESSAGE = "A person approved work on this slot; only a person can change or remove it.";
/** what made a person's approved work: an agent may not change these on such a slot */
const MADE_BY = ["kind", "prompts", "models", "words"] as const;

/** JSON with sorted keys: two records with the same entries compare equal whatever their key order */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** the slots a person approved work on: some part's latest decision mark is a person's approval */
export function personApprovedSlots(marks: readonly Mark[]): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const m of marks) {
    const key = `${m.slotId}\u0000${m.part}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const latest = latestStateMark(marks, m.slotId, m.part);
    if (latest?.kind === "approve" && latest.by === "person") out.add(m.slotId);
  }
  return out;
}

/** FORBIDDEN when the change removes a guarded slot or changes what made its approved work */
function refuseRewrites(before: readonly Slot[], after: readonly Slot[], guarded: ReadonlySet<string>): void {
  for (const id of guarded) {
    const was = before.find((s) => s.id === id);
    if (!was) continue; // the slot is already gone (an old mark): nothing to protect
    const now = after.find((s) => s.id === id);
    if (!now) throw new KernelError("FORBIDDEN", APPROVED_WORK_MESSAGE, `Slot ${id} would be removed. Ask the person; plan.stage shows where the plan stands.`);
    const changed = MADE_BY.filter((f) => stable(was[f]) !== stable(now[f]));
    if (changed.length > 0) throw new KernelError("FORBIDDEN", APPROVED_WORK_MESSAGE, `Slot ${id}: its ${changed.join(", ")} would change. Ask the person, or change another slot.`);
  }
}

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
  reopenedGate: z.string().optional().describe("set when this change put a passed gate back to waiting (an agent changed the plan after a person passed the plan gate): the stage id; a person passes it again"),
});

export function registerPlanEditCommands(ctx: PluginContext, repo: PlanRepo): () => void {
  type Cctx = { source: CommandSource; agent?: AgentCall; ctx?: { projectId?: string } };
  /** a plan of the OPEN project only (planOf.ts): another project's plan is NOT_FOUND */
  const planOf = (planId: string, cctx: Cctx): Promise<Plan> => planInProject(repo, planId, openProjectOf(ctx, cctx));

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
  const checkAndStore = async (planId: string, cctx: Cctx, build: (plan: Plan) => { slots: Plan["slots"]; references: Plan["references"] }) => {
    const first = await planOf(planId, cctx);
    refuseIfLocked(first);
    const rules = await rulesOf(first);
    const person = isPerson(cctx.source);
    // an agent may not remove or rewrite a slot a person approved work on (read before the lane: marks are their own store)
    const guarded = person ? new Set<string>() : personApprovedSlots(await repo.marksOf(planId));
    let outcome: { ok: boolean; faults: Fault[]; stored: boolean; reopenedGate?: string } = { ok: false, faults: [], stored: false };
    await repo.updatePlan(planId, (plan) => {
      refuseIfLocked(plan);
      // the app's own flags (needsPerson, faulty) are not the proposal's to set or clear
      const next = carryAppFlags(plan, build(plan));
      if (!person) refuseRewrites(plan.slots, next.slots, guarded);
      // a slot another agent claimed is theirs: changing it is BUSY (a person is never blocked)
      checkClaims(planId, changedSlotIds(plan.slots, next.slots), cctx.agent);
      const slots = renumberSlots(next.slots);
      const verdict = judge(plan, slots, next.references, rules);
      if (!verdict.ok) {
        outcome = { ...verdict, stored: false };
        return null;
      }
      const before = snapshotOf(plan);
      const after = snapshotOf({ slots, references: next.references });
      recordPlanEdit(planId, before, after);
      // an agent's change after a person passed the plan gate puts the gate back: the person looks again first
      const reopen = !person && plan.gates[PLAN_STAGE]?.state === "passed" && stable(before) !== stable(after);
      outcome = { ...verdict, stored: true, ...(reopen ? { reopenedGate: PLAN_STAGE } : {}) };
      const gates = reopen ? { ...plan.gates, [PLAN_STAGE]: { state: "waiting" as const, requestedBy: "agent" as const, requestedAt: Date.now() } } : plan.gates;
      return { ...plan, slots, references: next.references, gates };
    });
    // a rule that raised a fault FIRED (stored or refused); the knowledge plugin counts each plan · fault · slot once
    await noteRulesFired(ctx, planId, outcome.faults);
    return outcome;
  };

  ctx.commands.register(
    {
      name: "plan.propose",
      risk: "change",
      title: "Propose slots",
      description: "Hand over the whole set of slots (and optionally the references) for a plan, as data. Every rule is checked first — roles, product references, end frames, prompt length and forbidden words, and that the slots rebuild the script word for word — and ALL faults are answered at once. The proposal is stored WHOLE only when no blocking fault is left; otherwise nothing changes. It replaces the plan's slots. Waits for a person to confirm the script. From an agent, a slot a person approved work on may not be removed, nor its kind, prompts, models or words changed (FORBIDDEN), and a stored change after a person passed the plan gate puts that gate back to waiting (reopenedGate) — the person passes it again.",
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
    ({ planId, slots, references }, cctx) => checkAndStore(planId, cctx, (plan) => ({ slots, references: references ?? plan.references })),
  );

  ctx.commands.register(
    {
      name: "plan.patch",
      risk: "change",
      title: "Patch a plan",
      description: "Change a plan's slots or references with small ops: setSlot (change some fields), addSlot (optionally after a slot), removeSlot, moveSlot (to an index), setReference (add or replace), removeReference. The result is checked like a proposal and stored only when valid. One call is one undo step (Ctrl+Z in the Storyboard). Waits for a person to confirm the script. The same rules for a person's yes as plan.propose: an approved slot's kind, prompts, models and words are the person's, and an agent's change after the plan gate re-opens it.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        ops: z.array(PlanOpSchema).min(1).describe("the changes, applied in order"),
      }),
      result: OutcomeSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ planId, ops }, cctx) => checkAndStore(planId, cctx, (plan) => applyOps(plan, ops as PlanOp[])),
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
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ planId }, cctx) => {
      const plan = await planOf(planId, cctx);
      return judge(plan, plan.slots, plan.references, await rulesOf(plan));
    },
  );

  const view = manifest.contributes.tabs![0].id;
  return armPlanHistory(repo, view, (text, detail) => ctx.log.warn(text, detail instanceof Error ? detail.message : detail === undefined ? undefined : String(detail)));
}
