/**
 * The lesson loop's counts, reported by the production plugin (S7): how often each knowledge rule FIRED (a plan check
 * named it) and was BROKEN (a take failed a check bound to it). The knowledge plugin keeps the counts
 * (`knowledge.noteFired`, plugins and the system only); each incident has a `ref`, and the same ref counts once:
 *
 *   fired    `noteRulesFired` — after `plan.propose` / `plan.patch` checked a plan, every fault that names a rule;
 *            ref "<planId>:<fault code>:<slotId>" ("plan" for a fault of the whole plan). `plan.validate` is a read
 *            and counts nothing.
 *   broken   `armRuleCounts` — on every `check.verdict` that answers FAIL: the ACTIVE rules in the plan's scope
 *            (`knowledge.rulesFor`) whose binding is `check` and whose `blanks.check` names that check; counted only
 *            when the newest verdict of that check that stands for the take (`standingVerdicts`) is that FAIL;
 *            ref "<takeId>:<checkId>" — one count per take per check, however often it is re-checked.
 *
 * With the knowledge plugin off nothing is counted; a count that fails is a Terminal debug line, never an error.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KnowledgeRecordSchema, type Plan } from "../../kernel/protocol/harness";
import type { PlanRepo } from "./repo";
import type { Fault } from "./validate";
import { standingVerdicts } from "./verdicts";

const NOTE_FIRED = "knowledge.noteFired";
type Counter = Pick<PluginContext, "commands" | "log">;

async function note(ctx: Counter, ruleIds: string[], outcome: "fired" | "broken", ref: string): Promise<void> {
  try {
    const r = await ctx.commands.dispatch(NOTE_FIRED, { ruleIds, outcome, ref });
    if (!r.ok) ctx.log.debug(`the knowledge plugin did not count ${outcome} for ${ref}: ${r.error.message}`);
  } catch (e) {
    ctx.log.debug(`the knowledge plugin did not count ${outcome} for ${ref}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Count every rule a plan check's faults name, once per plan · fault · slot. */
export async function noteRulesFired(ctx: Counter, planId: string, faults: readonly Fault[]): Promise<void> {
  if (!ctx.commands.has(NOTE_FIRED)) return;
  const byRef = new Map<string, Set<string>>();
  for (const f of faults) {
    if (!f.rule) continue;
    const ref = `${planId}:${f.code}:${f.slotId ?? "plan"}`;
    const ids = byRef.get(ref) ?? new Set<string>();
    ids.add(f.rule);
    byRef.set(ref, ids);
  }
  for (const [ref, ids] of byRef) await note(ctx, [...ids], "fired", ref);
}

/** the active rules in the plan's scope bound to this check (binding `check`, `blanks.check` = the check id); null = cannot tell */
async function rulesBoundTo(ctx: Counter, plan: Plan, checkId: string): Promise<string[] | null> {
  if (!ctx.commands.has("knowledge.rulesFor")) return null;
  const r = await ctx.commands.dispatch("knowledge.rulesFor", {
    project: plan.projectId,
    ...(plan.brand !== undefined ? { brand: plan.brand } : {}),
    category: plan.category,
    ...(plan.provider !== undefined ? { provider: plan.provider } : {}),
  });
  if (!r.ok) return null;
  const rules = z.array(KnowledgeRecordSchema).safeParse((r.value as { rules?: unknown } | undefined)?.rules);
  if (!rules.success) return null;
  return rules.data.filter((k) => k.status === "active" && k.binding.kind === "check" && k.binding.blanks.check === checkId).map((k) => k.id);
}

/** one FAIL verdict: count the rules bound to its check as broken, when that FAIL is what stands for the take */
async function countBroken(ctx: Counter, repo: PlanRepo, p: { planId: string; takeId: string; checkId: string }): Promise<void> {
  const plan = await repo.getPlan(p.planId);
  if (!plan) return;
  const ruleIds = await rulesBoundTo(ctx, plan, p.checkId);
  if (!ruleIds || ruleIds.length === 0) return;
  const take = (await repo.takesOf(plan.id)).find((t) => t.id === p.takeId);
  if (!take) return;
  const standing = (await standingVerdicts(ctx, repo, plan, take))?.get(p.checkId);
  if (standing?.answer !== "FAIL") return; // a forged or older verdict is not the take's
  await note(ctx, ruleIds, "broken", `${p.takeId}:${p.checkId}`);
}

/** Listens to `check.verdict` while the plugin lives; returns the disposer. */
export function armRuleCounts(ctx: PluginContext, repo: PlanRepo): () => void {
  return ctx.events.on("check.verdict", (e) => {
    const p = e.payload as { planId?: unknown; takeId?: unknown; checkId?: unknown; answer?: unknown } | undefined;
    if (p?.answer !== "FAIL" || typeof p.planId !== "string" || typeof p.takeId !== "string" || typeof p.checkId !== "string") return;
    if (!ctx.commands.has(NOTE_FIRED)) return;
    void countBroken(ctx, repo, { planId: p.planId, takeId: p.takeId, checkId: p.checkId }).catch((e: unknown) =>
      ctx.log.debug(`a failed check could not be counted against its rules: ${e instanceof Error ? e.message : String(e)}`),
    );
  });
}
