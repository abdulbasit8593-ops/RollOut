/**
 * Faulty references (FR-CMP-06, namespace `plan`): a reference picture that
 * turns out wrong (the wrong bottle, an old label) is marked FAULTY, and the
 * app shows every take that was made from it.
 *
 *   made from  `takesMadeFrom` walks `refsUsed`: the takes that name the
 *              reference, then every take whose `refsUsed` names one of those
 *              takes (a clip made from a start frame made from it), to any
 *              depth — each with the take it came through (`via`) and how far
 *              (`depth`, 1 = it used the reference itself)
 *   the flag   `plan.markReferenceFaulty` stores `faulty { note, at, by }` on
 *              the reference (an app flag, not a plan edit: a proposal, a
 *              patch or an undo keeps it) and adds a `check` note — "made from
 *              a faulty reference: <note>" — for every APPROVED take made from
 *              it, so the person looks at it again. Agents may mark: it only
 *              flags. Only a person clears the flag — the record is STAMPED
 *              (`clearedAt`, `clearedBy`) and kept, never removed; the
 *              reference is faulty while its newest record is not cleared
 *              (`isFaultyRef`), and marking it again keeps the cleared records
 *              in `faulty.earlier` (the notes stay too)
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { PART_KINDS, ReferenceFaultSchema, TakeSchema, isFaultyRef, pageOf, pageSchema, type Mark, type Plan, type Reference, type ReferenceFault, type Take } from "../../kernel/protocol/harness";
import { personOnly } from "./guards";
import { noteRecord } from "./notes";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { PART_STATES, latestStateMark, partStateOf } from "./stages";

const isPerson = (source: CommandSource): boolean => source === "ui" || source === "keyboard";

/** one take made from a reference: the take, the take it came through (undefined = it used the reference itself) and how far */
export interface MadeFrom {
  take: Take;
  via?: string;
  depth: number;
}

/** every take made from the reference, directly or through takes made from it, to any depth (pure; each take once, at its shortest depth) */
export function takesMadeFrom(takes: readonly Take[], refId: string): MadeFrom[] {
  const out: MadeFrom[] = [];
  const seen = new Set<string>();
  let frontier: { id: string; depth: number }[] = [];
  for (const t of takes) {
    if (t.refsUsed.includes(refId) && !seen.has(t.id)) {
      seen.add(t.id);
      out.push({ take: t, depth: 1 });
      frontier.push({ id: t.id, depth: 1 });
    }
  }
  while (frontier.length > 0) {
    const next: { id: string; depth: number }[] = [];
    for (const f of frontier) {
      for (const t of takes) {
        if (seen.has(t.id) || !t.refsUsed.includes(f.id)) continue;
        seen.add(t.id);
        out.push({ take: t, via: f.id, depth: f.depth + 1 });
        next.push({ id: t.id, depth: f.depth + 1 });
      }
    }
    frontier = next;
  }
  return out;
}

/** is this take the approved take of its slot's part (the part's latest decision-mark approves it)? */
export const isApprovedTake = (take: Take, marks: readonly Mark[]): boolean => {
  const m = latestStateMark(marks, take.slotId, take.part);
  return m?.kind === "approve" && m.takeId === take.id;
};

const faultText = (note: string): string => `made from a faulty reference: ${note}`;

/** one fault record, without the earlier ones it carries */
const recordOf = (f: NonNullable<Reference["faulty"]>): ReferenceFault => {
  const { earlier: _earlier, ...one } = f;
  return one;
};

export function registerFaultyCommands(ctx: PluginContext, repo: PlanRepo): void {
  type Cctx = { source: CommandSource; ctx?: { projectId?: string } };
  const planHere = (planId: string, cctx: Cctx): Promise<Plan> => planOf(repo, planId, openProjectOf(ctx, cctx));
  const refOf = (plan: Plan, refId: string): Reference => {
    const r = plan.references.find((x) => x.id === refId);
    if (!r) throw new KernelError("NOT_FOUND", `No reference "${refId}" in plan "${plan.id}".`, "plan.get shows the plan's references.");
    return r;
  };
  const writable = (plan: Plan): void => {
    if (plan.readOnly) throw new KernelError("REJECTED", "This plan is read-only (an imported kit): its references are not marked.", "Make a new plan to work on an ad; an imported kit is only shown.");
  };

  ctx.commands.register(
    {
      name: "plan.markReferenceFaulty",
      risk: "change",
      title: "Mark a reference faulty",
      description:
        "Flag one of the plan's references as faulty, with a note saying what is wrong with it; then every approved take made from it (directly, or through a frame made from it) gets a check note — \"made from a faulty reference: <note>\" — for the person to look at again. An agent may mark a reference: it only flags, nothing is changed or deleted. plan.takesFromReference lists every take made from it; only a person clears the flag.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        refId: z.string().min(1).describe("the reference (plan.get lists the plan's references)"),
        note: z.string().trim().min(1).max(2000).describe("what is wrong with it, in plain words"),
      }),
      result: z.object({
        refId: z.string().describe("the reference"),
        already: z.boolean().describe("true = it was already marked faulty: nothing new was stored"),
        takes: z.number().int().describe("how many takes were made from it"),
        noteIds: z.array(z.string()).describe("the check notes added, one per approved take made from it"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, refId, note }, cctx) => {
      const plan = await planHere(planId, cctx);
      writable(plan);
      refOf(plan, refId);
      const by = isPerson(cctx.source) ? ("person" as const) : ("agent" as const);
      let already = false;
      await repo.updatePlan(planId, (p) => {
        const r = p.references.find((x) => x.id === refId);
        if (!r) throw new KernelError("NOT_FOUND", `No reference "${refId}" in plan "${planId}".`, "plan.get shows the plan's references.");
        if (isFaultyRef(r)) {
          already = true;
          return null;
        }
        // marked again after a person cleared it: the cleared records are kept, oldest first
        const earlier: ReferenceFault[] = r.faulty ? [...(r.faulty.earlier ?? []), recordOf(r.faulty)] : [];
        const faulty = { note, at: Date.now(), by, ...(earlier.length > 0 ? { earlier } : {}) };
        return { ...p, references: p.references.map((x) => (x.id === refId ? { ...x, faulty } : x)) };
      });
      const made = takesMadeFrom(await repo.takesOf(planId), refId);
      if (already) return { refId, already, takes: made.length, noteIds: [] };
      const marks = await repo.marksOf(planId);
      const notes = made
        .filter((m) => isApprovedTake(m.take, marks))
        .map((m) => noteRecord({ projectId: plan.projectId, planId, slotId: m.take.slotId, takeId: m.take.id, from: "check", kind: "picture", text: faultText(note), by }));
      await repo.addNotes(notes);
      return { refId, already, takes: made.length, noteIds: notes.map((n) => n.id) };
    },
  );

  ctx.commands.register(
    {
      name: "plan.clearReferenceFault",
      risk: "change",
      title: "Clear a reference's fault",
      description:
        "A person takes the faulty flag off a reference (it was right after all, or it was replaced): the fault record is stamped cleared (when, by whom) and kept, never removed. The check notes it caused are kept too.",
      params: z.object({ planId: z.string().min(1).describe("the plan id"), refId: z.string().min(1).describe("the reference") }),
      result: z.object({ refId: z.string().describe("the reference"), cleared: z.boolean().describe("false = it was not marked faulty (or already cleared)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ planId, refId }, cctx) => {
      personOnly(cctx.source, "clear a reference's fault");
      const plan = await planHere(planId, cctx);
      writable(plan);
      refOf(plan, refId);
      let cleared = false;
      await repo.updatePlan(planId, (p) => {
        const r = p.references.find((x) => x.id === refId);
        if (!r?.faulty || !isFaultyRef(r)) return null;
        cleared = true;
        const stamped = { ...r.faulty, clearedAt: Date.now(), clearedBy: "person" as const };
        return { ...p, references: p.references.map((x) => (x.id === refId ? { ...x, faulty: stamped } : x)) };
      });
      return { refId, cleared };
    },
  );

  const RowSchema = z.object({
    takeId: z.string().describe("the take"),
    slotId: z.string().describe("its slot"),
    part: z.enum(PART_KINDS).describe("its part"),
    n: z.number().int().describe("its number in the slot's part"),
    status: TakeSchema.shape.status.describe("whether its file arrived"),
    state: z.enum(PART_STATES).describe("the state of its slot's part now (approved, to-review, redo …)"),
    approved: z.boolean().describe("true = this take is the approved one of its part"),
    via: z.string().nullable().describe("the take it was made from (a start frame); null = it used the reference itself"),
    depth: z.number().int().describe("1 = it used the reference itself, 2 = made from a take that did, …"),
  });

  ctx.commands.register(
    {
      name: "plan.takesFromReference",
      risk: "read",
      title: "List the takes made from a reference",
      description:
        "Every take made from one of the plan's references — the takes that used it, then the takes made from those (a clip from a start frame made from it), to any depth — in slot order, each with its slot's state and whether it is the approved take, as a page (offset / limit; total, returned and next say what is left). Says whether the reference is faulty now, and its newest fault record (a cleared one included).",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        refId: z.string().min(1).describe("the reference (plan.get lists them)"),
        offset: z.number().int().min(0).default(0).describe("skip this many"),
        limit: z.number().int().min(1).max(500).default(100).describe("at most this many"),
      }),
      result: pageSchema(RowSchema).extend({
        refId: z.string().describe("the reference"),
        isFaulty: z.boolean().describe("true = marked faulty and not cleared by a person"),
        faulty: ReferenceFaultSchema.nullable().describe("its newest fault record (clearedAt set = a person cleared it); null = never marked"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, refId, offset, limit }, cctx) => {
      const plan = await planHere(planId, cctx);
      const ref = refOf(plan, refId);
      const takes = await repo.takesOf(planId);
      const marks = await repo.marksOf(planId);
      const order = new Map(plan.slots.map((s) => [s.id, s.order]));
      const rows = takesMadeFrom(takes, refId)
        .sort((a, b) => (order.get(a.take.slotId) ?? Infinity) - (order.get(b.take.slotId) ?? Infinity) || a.take.slotId.localeCompare(b.take.slotId) || a.take.part.localeCompare(b.take.part) || a.take.n - b.take.n)
        .map(({ take, via, depth }) => {
          const slot = plan.slots.find((s) => s.id === take.slotId);
          return {
            takeId: take.id,
            slotId: take.slotId,
            part: take.part,
            n: take.n,
            status: take.status,
            state: slot ? partStateOf(plan, slot, take.part, takes, marks) : ("nothing" as const),
            approved: isApprovedTake(take, marks),
            via: via ?? null,
            depth,
          };
        });
      return { ...pageOf(rows, offset, limit), refId, isFaulty: isFaultyRef(ref), faulty: ref.faulty ? recordOf(ref.faulty) : null };
    },
  );
}
