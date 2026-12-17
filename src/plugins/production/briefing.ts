/**
 * The agent's briefing for one plan and stage (FR-KNW-07): the state, the
 * rules in scope, the budget and what is waiting — in one small answer.
 * `buildBriefing` is pure; `registerBriefing` reads the plan, the rules
 * (knowledge.rulesFor) and the budget (spend.list) through commands only,
 * registers the `plan.briefing` command and the agent door's briefing source.
 * Every list is capped at 50 with the true total beside it (FR-AGT-06).
 */
import { z } from "zod";
import { registerBriefingSource } from "../../kernel/agent/briefing";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import type { KnowledgeRecord, Mark, Plan, Take } from "../../kernel/protocol/harness";
import type { SpendTotals } from "../../kernel/spend/spendBook";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { BRIEF_STAGE, PART_STATES, PLAN_STAGE, partStateOf, scriptConfirmed, stageView } from "./stages";

export const BRIEFING_CAP = 50;
const BLOCKERS_IN_BRIEFING = 10;
const RULE_TEXT_MAX = 400;

export interface Briefing {
  plan: { id: string; title: string; playbook: { id: string; version: number; label: string }; provider?: string; readOnly: boolean };
  stage: { current: string; stages: { id: string; label: string; state: string; blockers: string[]; blockersTotal: number }[] };
  slots: { total: number; byState: Record<string, number> };
  waiting: {
    toReview: { slotId: string; part: string; takeIds: string[] }[];
    redo: { slotId: string; part: string; note?: string }[];
    gatesRequested: string[];
    scriptToConfirm?: { source: string; firstLine: string };
  };
  budget: { approved: number; used: number; held: number; remaining: number } | null;
  rules: { total: number; byBinding: Record<string, number>; items: { id: string; title: string; text: string; binding: string; scope: { level: string; target?: string } }[] } | null;
  youMayNot: string[];
  next: string[];
  size: { bytes: number; note: string };
}

export interface BriefingInput {
  plan: Plan;
  takes: readonly Take[];
  marks: readonly Mark[];
  stage?: string;
  rules: KnowledgeRecord[] | null;
  /** how many active rules exist when `rules` is only the first page of them */
  rulesTotal?: number;
  spend: SpendTotals | null;
}

const cap = <T>(xs: readonly T[]): T[] => xs.slice(0, BRIEFING_CAP);
const bytesOf = (o: unknown): number => new TextEncoder().encode(JSON.stringify(o)).length;

export function buildBriefing(o: BriefingInput): Briefing {
  const { plan, takes, marks } = o;
  const pb = plan.playbook.frozen;
  const view = stageView(plan, takes, marks);
  const focus = o.stage && pb.stages.some((s) => s.id === o.stage) ? o.stage : view.current;

  // part states over the slots (extras are uploads kept from a kit, not made here)
  const byState: Record<string, number> = Object.fromEntries(PART_STATES.map((s) => [s, 0]));
  const toReview: Briefing["waiting"]["toReview"] = [];
  const redo: Briefing["waiting"]["redo"] = [];
  const notMade: { slotId: string; part: string; stage: string }[] = [];
  let parts = 0;
  const redoNote = new Map<string, string | undefined>();
  for (const m of marks) if ((m.kind === "redo" || m.kind === "reject") && m.note) redoNote.set(`${m.slotId}/${m.part}`, m.note);
  for (const slot of plan.slots) {
    const kind = pb.slotKinds.find((k) => k.id === slot.kind);
    for (const spec of kind?.parts ?? []) {
      if (spec.kind === "extra") continue;
      const st = partStateOf(plan, slot, spec.kind, takes, marks);
      byState[st]!++;
      parts++;
      if (st === "to-review" || st === "picked") toReview.push({ slotId: slot.id, part: spec.kind, takeIds: takes.filter((t) => t.slotId === slot.id && t.part === spec.kind && t.status === "arrived").map((t) => t.id).slice(0, 10) });
      else if (st === "redo") redo.push({ slotId: slot.id, part: spec.kind, ...(redoNote.get(`${slot.id}/${spec.kind}`) ? { note: redoNote.get(`${slot.id}/${spec.kind}`)! } : {}) });
      else if (st === "nothing") notMade.push({ slotId: slot.id, part: spec.kind, stage: spec.stage });
    }
  }

  const gatesRequested = pb.stages.filter((s) => s.id !== BRIEF_STAGE && plan.gates[s.id]?.state === "waiting").map((s) => s.id);
  const waiting: Briefing["waiting"] = { toReview: cap(toReview), redo: cap(redo), gatesRequested: cap(gatesRequested) };
  if (!scriptConfirmed(plan)) waiting.scriptToConfirm = { source: plan.script.source, firstLine: plan.script.firstLine };

  const budget = o.spend ? { approved: o.spend.approved, used: o.spend.used, held: o.spend.held, remaining: o.spend.remaining } : null;

  let rules: Briefing["rules"] = null;
  if (o.rules) {
    const byBinding: Record<string, number> = {};
    for (const r of o.rules) byBinding[r.binding.kind] = (byBinding[r.binding.kind] ?? 0) + 1;
    rules = {
      total: Math.max(o.rulesTotal ?? 0, o.rules.length),
      byBinding,
      items: cap(o.rules).map((r) => ({
        id: r.id,
        title: r.title,
        text: r.text.length > RULE_TEXT_MAX ? `${r.text.slice(0, RULE_TEXT_MAX)}…` : r.text,
        binding: r.binding.kind,
        scope: { level: r.scope.level, ...(r.scope.target !== undefined ? { target: r.scope.target } : {}) },
      })),
    };
  }

  // what an agent may not do here
  const youMayNot: string[] = [];
  if (plan.readOnly) youMayNot.push("change this read-only plan (an imported kit: no marks, gates, slots or takes)");
  const madeStages = [...new Set(pb.slotKinds.flatMap((k) => k.parts.filter((p) => p.kind !== "extra").map((p) => p.stage)))];
  const untrusted = madeStages.filter((s) => plan.trust[s]?.on !== true);
  if (!plan.readOnly) {
    if (untrusted.length === madeStages.length) youMayNot.push(`approve takes (trust is off for ${untrusted.join(", ")}; plan.pick records your choice, a person approves)`);
    else if (untrusted.length > 0) youMayNot.push(`approve takes in ${untrusted.join(", ")} (trust is off there; it is on for ${madeStages.filter((s) => !untrusted.includes(s)).join(", ")})`);
  }
  youMayNot.push("pass gates or confirm the script (plan.requestGate asks the person)");
  if (!budget || budget.remaining <= 0) youMayNot.push("spend without an approved amount (a person approves credits with spend.approve; spend.list shows what is left)");
  else youMayNot.push(`spend more than ${budget.remaining} credits (what is left of the approved amount)`);

  // the next steps for the stage this briefing is about
  const next: string[] = [];
  if (!scriptConfirmed(plan)) next.push(`wait: a person must confirm the script (${plan.script.source}) — nothing can be proposed or made until they do`);
  else if (plan.slots.length === 0) next.push("propose the plan with plan.propose (slots from the script's lines)");
  else if (plan.gates[PLAN_STAGE]?.state !== "passed") next.push(plan.gates[PLAN_STAGE]?.state === "waiting" ? "wait: the person has not passed the plan gate yet" : "ask the person to pass the plan gate with plan.requestGate { stage: \"plan\" }; refine the plan with plan.patch meanwhile");
  else if (plan.readOnly) next.push("read it: this plan is read-only");
  else {
    const stageParts = notMade.filter((n) => n.stage === focus);
    const partNames = [...new Set(stageParts.map((n) => n.part))];
    for (const part of partNames) next.push(`make the ${part}s of stage ${focus} with plan.generate { part: "${part}" } (${stageParts.filter((n) => n.part === part).length} slot${stageParts.filter((n) => n.part === part).length === 1 ? "" : "s"} have none)`);
    const stageRedo = redo.filter((r) => pb.slotKinds.some((k) => k.parts.some((p) => p.kind === r.part && p.stage === focus)));
    if (stageRedo.length > 0) next.push(`make again what was sent back (${stageRedo.length}: read the notes in plan.get { include: ["marks"] })`);
    const inStage = (part: string) => pb.slotKinds.some((k) => k.parts.some((p) => p.kind === part && p.stage === focus));
    const stageReview = toReview.filter((r) => inStage(r.part));
    if (stageReview.length > 0) next.push(`wait: ${stageReview.length} part${stageReview.length === 1 ? "" : "s"} of stage ${focus} wait for a person's review${untrusted.includes(focus) ? "" : " (trust is on: plan.pick approves for this stage)"}`);
    const row = view.stages.find((s) => s.id === focus);
    if (row && row.state !== "passed" && row.gate && row.blockers.length === 0 && plan.gates[focus]?.state !== "waiting") next.push(`the ${focus} stage looks done: ask the person to pass it with plan.requestGate { stage: "${focus}" }`);
  }
  if (next.length === 0) next.push("nothing to do now: read plan.stage for the state");

  const stages = view.stages.map((s) => ({ id: s.id, label: s.label, state: s.state, blockers: s.blockers.slice(0, BLOCKERS_IN_BRIEFING), blockersTotal: s.blockers.length }));
  const out: Briefing = {
    plan: { id: plan.id, title: plan.title, playbook: { id: plan.playbook.id, version: plan.playbook.version, label: pb.label }, ...(plan.provider ? { provider: plan.provider } : {}), readOnly: plan.readOnly },
    stage: { current: view.current, stages },
    slots: { total: plan.slots.length, byState },
    waiting,
    budget,
    rules,
    youMayNot,
    next: cap(next),
    size: { bytes: 0, note: "" },
  };
  const left: string[] = [];
  if (toReview.length > BRIEFING_CAP) left.push(`${toReview.length - BRIEFING_CAP} more parts to review (plan.get { include: ["takes","marks"] })`);
  if (redo.length > BRIEFING_CAP) left.push(`${redo.length - BRIEFING_CAP} more sent-back parts (plan.get { include: ["marks"] })`);
  if (stages.some((s) => s.blockersTotal > BLOCKERS_IN_BRIEFING)) left.push(`blockers are cut to ${BLOCKERS_IN_BRIEFING} per stage (plan.stage lists up to 50)`);
  if (rules && rules.total > rules.items.length) left.push(`${rules.total - rules.items.length} more rules (knowledge.list)`);
  out.size.note = left.length > 0 ? `Lists are capped at ${BRIEFING_CAP}. Left out: ${left.join("; ")}.` : `Complete: nothing was left out (lists are capped at ${BRIEFING_CAP}).`;
  out.size.bytes = bytesOf(out);
  out.size.bytes = bytesOf(out); // the size field itself changed the length once
  return out;
}

const value = (r: { ok: boolean; value?: unknown }): unknown => (r.ok ? r.value : undefined);

/** Registers `plan.briefing` and the agent door's briefing source; returns the disposer. */
export function registerBriefing(ctx: PluginContext, repo: PlanRepo): () => void {
  const briefFor = async (planId: string | undefined, stage: string | undefined, cctx?: { ctx?: { projectId?: string } }): Promise<Briefing> => {
    const projectId = openProjectOf(ctx, cctx);
    if (!projectId) throw new KernelError("NOT_AVAILABLE", "Open a project first.", "Plans belong to a project: open one (project.enter), then retry.");
    let id = planId;
    if (!id) {
      const plans = (await repo.listPlans(projectId)).filter((p) => !p.archived);
      if (plans.length === 0) throw new KernelError("NOT_FOUND", "The open project has no plan yet.", "Start one with plan.create.");
      if (plans.length > 1) throw new KernelError("BAD_PARAMS", "The open project has several plans: say which one.", `Pass planId: ${plans.map((p) => `${p.id} ("${p.title}")`).join(", ")}.`);
      id = plans[0]!.id;
    }
    const plan = await planOf(repo, id, projectId); // the open project's plan only
    if (stage !== undefined && !plan.playbook.frozen.stages.some((s) => s.id === stage)) throw new KernelError("NOT_FOUND", `The plan's playbook has no stage "${stage}".`, `Its stages: ${plan.playbook.frozen.stages.map((s) => s.id).join(", ")}.`);
    const [takes, marks] = [await repo.takesOf(id), await repo.marksOf(id)];
    const focus = stage ?? stageView(plan, takes, marks).current;
    // the other plugins answer through their commands; a missing one (or a refusal) leaves its part null
    const rulesAns = ctx.commands.has("knowledge.rulesFor")
      ? (value(await ctx.commands.dispatch("knowledge.rulesFor", { project: plan.projectId, ...(plan.brand ? { brand: plan.brand } : {}), category: plan.category, ...(plan.provider ? { provider: plan.provider } : {}), stage: focus })) as { rules?: KnowledgeRecord[]; total?: number } | undefined)
      : undefined;
    const spendAns = ctx.commands.has("spend.list") ? (value(await ctx.commands.dispatch("spend.list", { planId: id })) as SpendTotals | undefined) : undefined;
    return buildBriefing({
      plan,
      takes,
      marks,
      ...(stage !== undefined ? { stage } : {}),
      rules: rulesAns?.rules ?? null,
      ...(rulesAns?.total !== undefined ? { rulesTotal: rulesAns.total } : {}),
      spend: spendAns && typeof spendAns.remaining === "number" ? { approved: spendAns.approved, used: spendAns.used, held: spendAns.held, remaining: spendAns.remaining } : null,
    });
  };

  ctx.commands.register(
    {
      name: "plan.briefing",
      title: "Briefing for an agent",
      description: "Everything an agent needs before working on one plan and stage, in one small answer: the plan, the stages and their gates, how many slots are in each state, what is waiting for a person, the budget, the rules in scope (active only), what you may not do and what to do next. Lists are capped at 50 with the true totals beside them; size.note says what was left out. Without planId it uses the project's only plan.",
      params: z.object({ planId: z.string().min(1).optional().describe("the plan id; omit when the open project has exactly one plan"), stage: z.string().min(1).optional().describe("the stage the briefing is for (rules and next steps); default the current stage") }),
      result: z.object({
        plan: z.object({ id: z.string(), title: z.string(), playbook: z.object({ id: z.string(), version: z.number(), label: z.string() }), provider: z.string().optional(), readOnly: z.boolean() }),
        stage: z.object({ current: z.string(), stages: z.array(z.object({ id: z.string(), label: z.string(), state: z.string(), blockers: z.array(z.string()), blockersTotal: z.number() })) }),
        slots: z.object({ total: z.number(), byState: z.record(z.string(), z.number()) }),
        waiting: z.object({
          toReview: z.array(z.object({ slotId: z.string(), part: z.string(), takeIds: z.array(z.string()) })),
          redo: z.array(z.object({ slotId: z.string(), part: z.string(), note: z.string().optional() })),
          gatesRequested: z.array(z.string()),
          scriptToConfirm: z.object({ source: z.string(), firstLine: z.string() }).optional(),
        }),
        budget: z.object({ approved: z.number(), used: z.number(), held: z.number(), remaining: z.number() }).nullable(),
        rules: z
          .object({ total: z.number(), byBinding: z.record(z.string(), z.number()), items: z.array(z.object({ id: z.string(), title: z.string(), text: z.string(), binding: z.string(), scope: z.object({ level: z.string(), target: z.string().optional() }) })) })
          .nullable(),
        youMayNot: z.array(z.string()),
        next: z.array(z.string()),
        size: z.object({ bytes: z.number(), note: z.string() }),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    ({ planId, stage }, cctx) => briefFor(planId, stage, cctx),
  );

  return registerBriefingSource(({ planId, stage }) => briefFor(planId, stage));
}
