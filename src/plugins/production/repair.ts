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
 *              PERSON mark on that part (stages.ts `agentRepairsSince`); once
 *              they reach the playbook's `part.repairs` (default 2) the part
 *              WAITS FOR A PERSON (`waitsForPerson`): the agent's next repair
 *              is refused (NOT_READY "Two repairs are used; the slot waits for
 *              a person.") and so is its plan.generate of that part, until a
 *              person marks the part (any mark). The price only reads: it
 *              writes nothing. A person repairs without a limit.
 *   the flag   so the person SEES the slot waiting, `needsPerson` is stored on
 *              the slot in the background when the agent's repair that reached
 *              the limit ends failed — its request made no file (the run's
 *              `stored` hook) or a check answered FAIL on it (`check.verdict`);
 *              a person's mark on the part clears it in the store
 *   in doubt   an agent's repair is refused (NOT_READY) while a paid request
 *              of that part of the slot has no known ending (requestKeys.ts):
 *              a person resolves it in Activity first
 *   one door   the repair goes through the plan maker of generate.ts — risk
 *              spend, the same price rule, the same pinning, the same claims,
 *              account check and synchronous live-slot re-check (a second call
 *              while it runs is BUSY)
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { PRICE_UNITS, type CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import type { PartKind, Slot } from "../../kernel/protocol/harness";
import { checkClaims } from "./claims";
import type { Caller, PlanMaker, Prepared } from "./generate";
import { liveSlotsOf } from "./liveSlots";
import { locateTake } from "./planOf";
import { PLAN_CHANGED, type PlanChangedPayload, type PlanRepo } from "./repo";
import { inDoubtError, slotsInDoubt } from "./requestKeys";
import { agentRepairsSince, canMake, flaggedForPerson, partStateOf, repairLimitOf, repairsSince, waitsForPerson } from "./stages";
import { standingVerdicts } from "./verdicts";

const isPerson = (source: CommandSource | undefined): boolean => source === "ui" || source === "keyboard";

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
/** "Two repairs are used; the slot waits for a person." (the limit in words) */
export const limitMessage = (limit: number): string => `${NUMBER_WORDS[limit] ?? String(limit)} repair${limit === 1 ? " is" : "s are"} used; the slot waits for a person.`;

/** the refusal at the limit (pure — the price writes nothing): the agent is told to stop */
function limitError(limit: number, slotId: string, part: PartKind): KernelError {
  return new KernelError("NOT_READY", limitMessage(limit), `Slot ${slotId}: the ${part} waits for a person's decision (approve, send back or clear a take).`, {
    meaning: "The agent used every repair it may make of this part; a person decides next.",
    next: "Stop working on this slot: plan.addNote can tell the person what you tried; plan.notes shows their answer.",
  });
}

/**
 * Stores the slot's `needsPerson` flag for the part when an agent's repairs of it reached the limit since a person last
 * marked it and no flag stands yet (a background write, never in a price). Answers whether it wrote one.
 */
export async function flagIfRepairsUsed(repo: PlanRepo, planId: string, slotId: string, part: PartKind): Promise<boolean> {
  const takes = await repo.takesOf(planId);
  const marks = await repo.marksOf(planId);
  let flagged = false;
  await repo.updatePlan(planId, (p) => {
    const s = p.slots.find((x) => x.id === slotId);
    if (!s || flaggedForPerson(s, part, marks)) return null; // gone, or already flagged
    if (agentRepairsSince(takes, marks, slotId, part).length < repairLimitOf(p, s, part)) return null;
    flagged = true;
    const flags = [...(s.needsPerson ?? []).filter((f) => f.part !== part), { part, at: Date.now() }];
    return { ...p, slots: p.slots.map((x) => (x.id === slotId ? { ...x, needsPerson: flags } : x)) };
  });
  return flagged;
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
    checkClaims(plan.id, [slot.id], caller);
    const tries = repairsSince(b.takes, b.marks, slot.id, part);
    if (!person) {
      // the agent's repairs since a person last marked the part reached the limit (or the flag stands): a person decides
      if (waitsForPerson(plan, slot, part, b.takes, b.marks)) throw limitError(repairLimitOf(plan, slot, part), slot.id, part);
      // a paid request of this part with no known ending: sending again could pay twice
      if ((await slotsInDoubt(ctx, plan.id, part)).has(slot.id)) throw inDoubtError([slot.id], part);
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
        "Make ONE new take of a failed take's slot and part, with a changed prompt, model or references for this request only (the plan's slot is not edited); the new take records which take it repairs and which try it is. Only a take whose newest verdict of some check is FAIL is repaired (else NOT_READY), and not once the part has an approved take (REJECTED). An agent may repair a part at most twice (the playbook's repairs) since a person last marked it; then the part waits for a person — the next repair and the agent's plan.generate of it are refused (NOT_READY) until a person marks the part. An agent's repair is also refused (NOT_READY) while a paid request of that part has no known ending: a person resolves it in Activity first. A person repairs without a limit. It spends exactly like plan.generate (one take's price from the provider's catalog, inside an amount a person approved — otherwise NEEDS_APPROVAL), and is refused BUSY for a slot another agent claimed or one being made. Answers at once with the run id; the take arrives as the run goes (plan.changed).",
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
      // an agent's repair that made no file ended failed: flag the slot when it was the last one the agent may make
      stored: (p, takes, madeBy) => {
        if (isPerson(madeBy?.source) || takes.length === 0 || takes.some((t) => t.status === "arrived")) return;
        flagInBackground(ctx, repo, p.plan.id, p.requests[0]!.slot.id, p.part);
      },
    },
  );
}

/** the background flag write: a failure is a Terminal debug line, never an error of the run */
function flagInBackground(ctx: PluginContext, repo: PlanRepo, planId: string, slotId: string, part: PartKind): void {
  void flagIfRepairsUsed(repo, planId, slotId, part).catch((err: unknown) =>
    ctx.log.debug(`plan ${planId}: slot ${slotId} could not be flagged as waiting for a person`, err instanceof Error ? err.message : String(err)),
  );
}

export interface RepairParams {
  takeId: string;
  prompt?: string;
  model?: string;
  refIds?: string[];
}

/**
 * The stored `needsPerson` flag, kept in step in the background (armed in activate; the disposer stops both):
 *   set    on a `check.verdict` FAIL of an agent's repair take, when that repair reached the limit (`flagIfRepairsUsed`)
 *   clear  once a person has marked the part (the flag's reading, `flaggedForPerson`, already ignores it from that
 *          moment — this keeps the stored plan honest)
 */
export function armNeedsPerson(ctx: PluginContext, repo: PlanRepo): () => void {
  const offVerdicts = ctx.events.on("check.verdict", (e) => {
    const v = e.payload as { planId?: unknown; takeId?: unknown; answer?: unknown } | undefined;
    if (v?.answer !== "FAIL" || typeof v.planId !== "string" || typeof v.takeId !== "string") return;
    const planId = v.planId;
    const takeId = v.takeId;
    void (async () => {
      const take = (await repo.takesOf(planId)).find((t) => t.id === takeId);
      if (!take?.repair || isPerson(take.madeBy?.source)) return; // only an agent's repair counts toward the limit
      flagInBackground(ctx, repo, planId, take.slotId, take.part);
    })().catch((err: unknown) => ctx.log.debug(`plan ${planId}: a failed repair could not be read`, err instanceof Error ? err.message : String(err)));
  });
  const offMarks = ctx.events.on(PLAN_CHANGED, (e) => {
    const { planId, what } = (e.payload ?? {}) as Partial<PlanChangedPayload>;
    if (what !== "marks" || typeof planId !== "string") return;
    void (async () => {
      const plan = await repo.getPlan(planId);
      if (!plan || !plan.slots.some((s) => s.needsPerson?.length)) return;
      const marks = await repo.marksOf(planId);
      const cleared = (s: Slot) => (s.needsPerson ?? []).filter((f) => flaggedForPerson({ ...s, needsPerson: [f] }, f.part, marks));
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
  return () => {
    offVerdicts();
    offMarks();
  };
}
