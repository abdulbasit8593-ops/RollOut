/**
 * The repair loop (FR-CHK-10, namespace `plan`): `plan.repair { takeId, prompt?,
 * model?, refIds? }` makes ONE new take of a failed take's slot and part — with
 * a changed prompt, model or references for THIS request only (the plan's slot
 * is never edited) — and the new take records `repair: { of, try }`.
 *
 *   failed     only a take whose newest standing verdict of some check is FAIL
 *              is repaired (verdicts.ts `standingVerdicts`; NOT_READY "Only a
 *              failed take is repaired." — also when the checks are off)
 *   passed     a part with an approved take is done (REJECTED "This part
 *              already passed.")
 *   the limit  an agent's repairs of a slot's part are counted since the last
 *              PERSON mark on that part; at the playbook's `part.repairs`
 *              (default 2) the next one is refused (NOT_READY "Two repairs are
 *              used; the slot waits for a person.") and the slot gets the
 *              `needsPerson` flag for the part: an agent's plan.generate leaves
 *              it alone too, until a person marks the part (any mark — the
 *              flag is cleared in the store when one arrives). A person
 *              repairs without a limit.
 *   one door   the repair goes through the plan maker of generate.ts — risk
 *              spend, the same price rule, the same pinning, the same claims,
 *              account check and synchronous live-slot re-check (a second call
 *              while it runs is BUSY)
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { PRICE_UNITS, type CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { partSpecOf, type Mark, type PartKind, type Plan, type Slot, type Take } from "../../kernel/protocol/harness";
import { checkClaims } from "./claims";
import type { Caller, PlanMaker, Prepared } from "./generate";
import { liveSlotsOf } from "./liveSlots";
import { locateTake } from "./planOf";
import { PLAN_CHANGED, type PlanChangedPayload, type PlanRepo } from "./repo";
import { canMake, lastPersonMarkAt, partStateOf, waitsForPerson } from "./stages";
import { standingVerdicts } from "./verdicts";

const isPerson = (source: CommandSource | undefined): boolean => source === "ui" || source === "keyboard";

/** how many repairs an agent may make of a part before the slot waits for a person, when the playbook does not say */
export const DEFAULT_REPAIRS = 2;

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
/** "Two repairs are used; the slot waits for a person." (the limit in words) */
export const limitMessage = (limit: number): string => `${NUMBER_WORDS[limit] ?? String(limit)} repair${limit === 1 ? " is" : "s are"} used; the slot waits for a person.`;

/** the repair takes of a slot's part made since the last person mark on it (`since` undefined = ever) */
function repairsSince(takes: readonly Take[], slotId: string, part: PartKind, since: number | undefined): Take[] {
  return takes.filter((t) => t.slotId === slotId && t.part === part && t.repair !== undefined && (since === undefined || t.createdAt >= since));
}

/** the refusal at the limit: the slot is flagged for the part (a flag a person's mark already cleared is set anew) and the agent is told to stop */
async function refuseAtLimit(repo: PlanRepo, plan: Plan, slot: Slot, part: PartKind, limit: number, marks: readonly Mark[]): Promise<never> {
  await repo.updatePlan(plan.id, (p) => {
    const s = p.slots.find((x) => x.id === slot.id);
    if (!s || waitsForPerson(s, part, marks)) return null; // gone, or already waiting
    const flags = [...(s.needsPerson ?? []).filter((f) => f.part !== part), { part, at: Date.now() }];
    return { ...p, slots: p.slots.map((x) => (x.id === slot.id ? { ...x, needsPerson: flags } : x)) };
  });
  throw new KernelError("NOT_READY", limitMessage(limit), `Slot ${slot.id}: the ${part} waits for a person's decision (approve, send back or clear a take).`, {
    meaning: "The agent used every repair it may make of this part; a person decides next.",
    next: "Stop working on this slot: plan.addNote can tell the person what you tried; plan.notes shows their answer.",
  });
}

export function registerRepairCommand(ctx: PluginContext, repo: PlanRepo, maker: PlanMaker): void {
  const prepare = async ({ takeId, prompt, model, refIds }: RepairParams, caller: Caller, projectId: string | null): Promise<Prepared> => {
    const { plan, slot, take } = await locateTake(repo, takeId, projectId); // the open project's takes only
    const part = take.part;
    const b = await maker.basis(plan, part);
    const made = canMake(plan, slot.id, part, b.takes, b.marks);
    if (!made.ok) throw new KernelError("NOT_READY", made.reason, "plan.stage shows what is waiting for a person.");

    const standing = await standingVerdicts(ctx, repo, plan, take);
    const failed = standing ? [...standing.values()].filter((v) => v.answer === "FAIL") : [];
    if (failed.length === 0) {
      throw new KernelError(
        "NOT_READY",
        "Only a failed take is repaired.",
        standing === null ? "The checks (the verify plugin) are off or did not answer, so no verdict of this take could be read." : `No check's newest verdict on take ${take.id} is FAIL; check.verdicts shows them.`,
        { meaning: "A repair answers a check that failed; this take has none.", next: "Review the take instead (plan.pick, plan.redo), or run its checks (plan.runChecks)." },
      );
    }
    if (partStateOf(plan, slot, part, b.takes, b.marks) === "approved") {
      throw new KernelError("REJECTED", "This part already passed.", `Slot ${slot.id}: its ${part} has an approved take; nothing is repaired after an approval.`);
    }

    const person = isPerson(caller.source);
    checkClaims(plan.id, [slot.id], caller.agent);
    const since = lastPersonMarkAt(b.marks, slot.id, part);
    const tries = repairsSince(b.takes, slot.id, part, since);
    if (!person) {
      const limit = partSpecOf(plan.playbook.frozen, slot.kind, part)?.repairs ?? DEFAULT_REPAIRS;
      if (waitsForPerson(slot, part, b.marks)) await refuseAtLimit(repo, plan, slot, part, limit, b.marks);
      // the repairs an agent asked for count toward the limit (one whose maker is not known counts too; a person's never)
      const agentTries = tries.filter((t) => !isPerson(t.madeBy?.source)).length;
      if (agentTries >= limit) await refuseAtLimit(repo, plan, slot, part, limit, b.marks);
    }
    if (model !== undefined && !b.provider.models.some((m) => m.id === model)) {
      throw new KernelError("BAD_PARAMS", `The provider "${b.providerId}" has no model "${model}".`, `Its ${b.kind} models: ${b.provider.models.filter((m) => m.kind === b.kind).map((m) => m.id).join(", ") || "none"}.`);
    }
    if (liveSlotsOf(plan.id).has(slot.id)) throw new KernelError("BUSY", `Slot ${slot.id} is being made right now.`, "Wait for its run to end (Processes), then ask again.");
    const request = maker.request(b, slot, 1, { ...(prompt !== undefined ? { prompt } : {}), ...(model !== undefined ? { model } : {}), ...(refIds !== undefined ? { refIds } : {}) });
    return maker.finish(b, [request], { repair: { of: take.id, try: tries.length + 1 } });
  };

  maker.registerPaid(
    {
      name: "plan.repair",
      title: "Repair a failed take",
      description:
        "Make ONE new take of a failed take's slot and part, with a changed prompt, model or references for this request only (the plan's slot is not edited); the new take records which take it repairs and which try it is. Only a take whose newest verdict of some check is FAIL is repaired (else NOT_READY), and not once the part has an approved take (REJECTED). An agent may repair a part at most twice (the playbook's repairs) since a person last marked it; the next try is refused (NOT_READY) and the slot waits for a person — plan.generate leaves it too, until a person marks the part. A person repairs without a limit. It spends exactly like plan.generate (one take's price from the provider's catalog, inside an amount a person approved — otherwise NEEDS_APPROVAL), and is refused BUSY for a slot another agent claimed or one being made. Answers at once with the run id; the take arrives as the run goes (plan.changed).",
      params: z.object({
        takeId: z.string().min(1).describe("the failed take to repair (plan.get lists the takes; check.verdicts shows why it failed)"),
        prompt: z.string().min(1).max(8000).optional().describe("the prompt for this request only; default the slot's prompt for the part"),
        model: z.string().min(1).optional().describe("the model for this request only (the provider's id); default the slot's model"),
        refIds: z.array(z.string().min(1)).max(10).optional().describe("the plan's references to send with this request only, replacing the slot's (plan.get lists them); not for a clip made from its start frame"),
      }),
      result: z.object({
        runId: z.string().describe("the run that makes the take (Processes shows it)"),
        slotId: z.string().describe("the slot the new take belongs to"),
        part: z.string().describe("the part it makes"),
        try: z.number().int().describe("which repair of this part since a person last marked it (1, 2 …)"),
        quote: z
          .object({
            amount: z.number().nullable().describe("in unit; null = the price is not known"),
            unit: z.enum(PRICE_UNITS).describe("credits (the provider's own) or usd"),
            items: z.string().describe("what is bought, in words"),
            simulated: z.boolean().optional().describe("true = nothing is really spent"),
            planId: z.string().optional().describe("the plan whose approvals pay first"),
          })
          .describe("what the repair costs, as the spend gate priced it"),
        warnings: z.array(z.string()).optional().describe("what the app could not check (which account the provider uses …)"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    prepare,
    {
      runName: "plan.repair",
      title: (p) => `Repair ${p.requests[0]!.slot.id} ${p.part} (try ${p.repair!.try}) · ${p.plan.title}`,
      answer: (p, runId) => ({
        runId,
        slotId: p.requests[0]!.slot.id,
        part: p.part,
        try: p.repair!.try,
        quote: p.quote,
        ...(p.warnings.length > 0 ? { warnings: p.warnings } : {}),
      }),
    },
  );
}

export interface RepairParams {
  takeId: string;
  prompt?: string;
  model?: string;
  refIds?: string[];
}

/**
 * Clears a stored `needsPerson` flag once a person has marked that part (the flag's reading, `waitsForPerson`, already
 * ignores it from that moment — this keeps the stored plan honest). Armed in activate; the disposer stops it.
 */
export function armNeedsPersonClear(ctx: PluginContext, repo: PlanRepo): () => void {
  return ctx.events.on(PLAN_CHANGED, (e) => {
    const { planId, what } = (e.payload ?? {}) as Partial<PlanChangedPayload>;
    if (what !== "marks" || typeof planId !== "string") return;
    void (async () => {
      const plan = await repo.getPlan(planId);
      if (!plan || !plan.slots.some((s) => s.needsPerson?.length)) return;
      const marks = await repo.marksOf(planId);
      const cleared = (s: Slot) => (s.needsPerson ?? []).filter((f) => waitsForPerson({ ...s, needsPerson: [f] }, f.part, marks));
      if (plan.slots.every((s) => cleared(s).length === (s.needsPerson?.length ?? 0))) return;
      await repo.updatePlan(planId, (p) => ({
        ...p,
        slots: p.slots.map((s) => {
          if (!s.needsPerson) return s;
          const left = cleared(s);
          if (left.length === s.needsPerson.length) return s;
          const { needsPerson: _gone, ...rest } = s;
          return left.length > 0 ? { ...rest, needsPerson: left } : (rest as Slot);
        }),
      }));
    })().catch((err: unknown) => ctx.log.debug(`plan ${planId}: a slot's "waits for a person" flag could not be cleared`, err instanceof Error ? err.message : String(err)));
  });
}
