/**
 * Checks on arrival (namespace `plan`): the bridge from the plan's takes to
 * the verify plugin's checks, through its command `check.run` (plugins never
 * import each other).
 *
 * `subjectsFor` (pure) turns every take that ARRIVED with a copy on disk
 * (`diskPath` — the worker reads files) into a check subject with what the
 * plan expects of it: the seconds it was asked for, the playbook's aspect
 * (and size, when the playbook names one), the APPROVED start frame's disk
 * copy for a video or line take, the line's words for a line take, and
 * whether the slot kind is silent. `plan.runChecks` sends each part's takes
 * with the checks the playbook names for that part (a part that names none is
 * not sent): one `check.run` per list of checks, and the verdicts arrive later
 * as `check.verdict` events. With the verify plugin off it answers queued 0
 * and says so. `sendTakesToChecks` is the body: the command reaches the plan
 * in the OPEN project first; a plan.generate run hands over its OWN plan when
 * it ends, so the takes it made are checked whatever project is open by then.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandResult } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { partSpecOf, slotKindOf, type CheckSubject, type Mark, type Plan, type Take } from "../../kernel/protocol/harness";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { latestStateMark } from "./stages";

/** the approved take of a part of a slot (the latest decision-mark is an approval), when it has one */
function approvedTake(byId: ReadonlyMap<string, Take>, marks: readonly Mark[], slotId: string, part: Take["part"]): Take | undefined {
  const m = latestStateMark(marks, slotId, part);
  return m?.kind === "approve" && m.takeId ? byId.get(m.takeId) : undefined;
}

/** The check subjects of a plan's takes (every take that arrived with a disk copy and whose slot the plan still has). */
export function subjectsFor(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): CheckSubject[] {
  const pb = plan.playbook.frozen;
  const byId = new Map(takes.map((t) => [t.id, t]));
  const out: CheckSubject[] = [];
  for (const t of takes) {
    if (t.status !== "arrived" || !t.diskPath) continue;
    const slot = plan.slots.find((s) => s.id === t.slotId);
    if (!slot) continue;
    const kind = slotKindOf(pb, slot.kind);
    const moving = t.part === "video" || t.part === "line";
    const expect: CheckSubject["expect"] = { aspect: pb.format.aspect };
    if (pb.format.width !== undefined && pb.format.height !== undefined) {
      expect.width = pb.format.width;
      expect.height = pb.format.height;
    }
    if (moving && typeof t.settings.seconds === "number") expect.seconds = t.settings.seconds;
    if (moving) {
      const frame = approvedTake(byId, marks, slot.id, "frame");
      if (frame?.diskPath) expect.startFramePath = frame.diskPath;
    }
    if (t.part === "line") {
      const line = slot.lineId ? plan.script.lines.find((l) => l.id === slot.lineId) : undefined;
      const words = (line?.text ?? slot.words).trim();
      if (words) expect.words = words;
    }
    if (kind) expect.silent = kind.silent;
    out.push({ planId: plan.id, takeId: t.id, slotId: slot.id, part: t.part, kind: t.kind, path: t.diskPath, expect });
  }
  return out;
}

export interface ChecksSent {
  queued: number;
  runIds: string[];
  subjects: number;
  note?: string;
}

/**
 * Sends a plan's arrived takes (all, or `takeIds`) to the verify plugin's check.run, each part's with the checks the
 * playbook names for it. `plan` is a plan already reached — plan.runChecks finds it in the open project; a
 * plan.generate run passes its own — so nothing here asks which project is open. NOT_FOUND for a take id the plan
 * does not have; a refused check.run is thrown as its error.
 */
export async function sendTakesToChecks(
  ctx: Pick<PluginContext, "commands">,
  repo: PlanRepo,
  plan: Plan,
  takeIds: readonly string[] | undefined,
  dispatch: (name: string, params: unknown) => Promise<CommandResult>,
): Promise<ChecksSent> {
  const planId = plan.id;
  const takes = await repo.takesOf(planId);
  const wanted = takeIds ? new Set(takeIds) : null;
  if (wanted) {
    const unknown = [...wanted].filter((id) => !takes.some((t) => t.id === id));
    if (unknown.length) throw new KernelError("NOT_FOUND", `No take ${unknown.slice(0, 5).join(", ")} in plan "${planId}".`, "plan.get { include: [\"takes\"] } lists the plan's takes.");
  }
  const chosen = takes.filter((t) => (wanted ? wanted.has(t.id) : true) && t.status === "arrived");
  const noDisk = chosen.filter((t) => !t.diskPath).length;
  const notes: string[] = [];
  if (noDisk > 0) notes.push(`${noDisk} take${noDisk === 1 ? " has" : "s have"} no copy on disk (only the desktop app writes one) and ${noDisk === 1 ? "was" : "were"} not checked.`);
  const subjects = subjectsFor(plan, takes, await repo.marksOf(planId)).filter((s) => !wanted || wanted.has(s.takeId));
  // each part's takes go with the checks the playbook names for it; a part that names none is not sent
  const groups = new Map<string, { checks: string[]; subjects: CheckSubject[] }>();
  for (const s of subjects) {
    const slot = plan.slots.find((x) => x.id === s.slotId)!;
    const checks = partSpecOf(plan.playbook.frozen, slot.kind, s.part)?.checks ?? [];
    if (checks.length === 0) continue;
    const key = [...checks].sort().join(",");
    const g = groups.get(key) ?? { checks, subjects: [] };
    g.subjects.push(s);
    groups.set(key, g);
  }
  const sent = [...groups.values()].reduce((n, g) => n + g.subjects.length, 0);
  if (sent === 0) return { queued: 0, runIds: [], subjects: 0, ...(notes.length ? { note: notes.join(" ") } : {}) };
  if (!ctx.commands.has("check.run")) return { queued: 0, runIds: [], subjects: 0, note: ["The verify plugin is off: no check ran.", ...notes].join(" ") };
  let queued = 0;
  const runIds: string[] = [];
  for (const g of groups.values()) {
    const r = await dispatch("check.run", { subjects: g.subjects, checks: g.checks });
    if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail);
    const v = r.value as { runId: string; queued: number };
    queued += v.queued;
    runIds.push(v.runId);
  }
  return { queued, runIds, subjects: sent, ...(notes.length ? { note: notes.join(" ") } : {}) };
}

export function registerRunChecksCommand(ctx: PluginContext, repo: PlanRepo): void {
  ctx.commands.register(
    {
      name: "plan.runChecks",
      risk: "change",
      title: "Check a plan's takes",
      description: "Run the checks the playbook names for each part (a b-roll video: startFrame, mediaShape, noSpeech) on the plan's takes that arrived with a copy on disk — all of them, or the takeIds given — through the verify plugin's check.run. Answers at once with how many verdicts are queued; they arrive as check.verdict events (check.verdicts reads them). plan.generate runs this on every take it makes. With the verify plugin off it answers queued 0 and a note.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        takeIds: z.array(z.string().min(1)).min(1).optional().describe("only these takes (plan.get lists them); default every take of the plan"),
      }),
      result: z.object({
        queued: z.number().int().describe("how many verdicts will be made"),
        runIds: z.array(z.string()).describe("the check runs (one per list of checks; Processes shows them)"),
        subjects: z.number().int().describe("how many takes were sent to be checked"),
        note: z.string().optional().describe("what was not checked, and why"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, takeIds }, cctx) => {
      const plan = await planOf(repo, planId, openProjectOf(ctx, cctx)); // the open project's plan only
      return sendTakesToChecks(ctx, repo, plan, takeIds, cctx.dispatch);
    },
  );
}
