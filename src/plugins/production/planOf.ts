/**
 * A plan of record is reached only from ITS OWN project. Every plan.* command that names a plan or a take finds it
 * here, and a plan of another project answers NOT_FOUND "No plan … in this project." — exactly as if it did not
 * exist: with project A open, an agent never reads, generates, proposes, patches, gates or clears marks on project
 * B's plans, and project A's budget never pays for B's work.
 *
 * The open project is the plugin's project door (`ctx.project.current()`, the one `plan.list` lists), else the
 * command's own correlation stamp (`cctx.ctx.projectId`, the bus's context hook). No open project = no plan.
 */
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import type { Plan, Slot, Take } from "../../kernel/protocol/harness";
import type { PlanRepo } from "./repo";

/** the open project's id: the plugin's project door, else the command's correlation stamp; null when none is open */
export function openProjectOf(ctx: Pick<PluginContext, "project">, cctx?: { ctx?: { projectId?: string } }): string | null {
  return ctx.project.current() ?? cctx?.ctx?.projectId ?? null;
}

/** the refusal for a plan that is not the open project's (or does not exist): the same words either way */
export const noPlanHere = (planId: string): KernelError => new KernelError("NOT_FOUND", `No plan "${planId}" in this project.`, "plan.list lists the plans of the open project.");

/** A plan of the OPEN project (`projectId`), or NOT_FOUND. */
export async function planOf(repo: PlanRepo, planId: string, projectId: string | null): Promise<Plan> {
  const plan = await repo.getPlan(planId);
  if (!plan || projectId === null || plan.projectId !== projectId) throw noPlanHere(planId);
  return plan;
}

/** The plan, slot and take a takeId names — searched in the OPEN project's plans only; NOT_FOUND otherwise. */
export async function locateTake(repo: PlanRepo, takeId: string, projectId: string | null): Promise<{ plan: Plan; slot: Slot; take: Take }> {
  if (projectId !== null) {
    for (const plan of await repo.listPlans(projectId)) {
      const take = (await repo.takesOf(plan.id)).find((t) => t.id === takeId);
      if (!take) continue;
      const slot = plan.slots.find((s) => s.id === take.slotId);
      if (!slot) throw new KernelError("NOT_FOUND", `The take "${takeId}" names slot "${take.slotId}", which the plan no longer has.`, "plan.get shows the plan's slots.");
      return { plan, slot, take };
    }
  }
  throw new KernelError("NOT_FOUND", `No take "${takeId}" in the open project's plans.`, "plan.get { include: [\"takes\"] } lists a plan's takes.");
}
