/**
 * The plan of record's own commands (namespace `plan`): list the open
 * project's plans, read one whole (its takes and marks as complete pages),
 * list the playbooks, start a plan from a playbook and a script, and archive
 * one (a person's decision — archive hides, nothing is deleted).
 *
 * The pattern every later plan.* concern copies: ONE file per concern,
 * `register<Concern>Commands(ctx, repo)`, every change through the repo
 * (whose writes announce `plan.changed`), read-modify-write through
 * `repo.updatePlan`, a person's decision behind `personOnly` and
 * `agentVisible: false`, a list answer that says what it left out.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { MarkSchema, PlanSchema, SECTION_KINDS, TakeSchema, pageOf, pageSchema, type Mark, type Page, type Plan, type Take } from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { allPlaybooks, findPlaybook, latestPlaybook } from "./playbooks";
import type { PlanRepo } from "./repo";
import { parseScriptText, scriptFromSections } from "./script";
import { PlanSummarySchema, PlaybookSummarySchema, planSummary, playbookSummary } from "./summaries";
import { personOnly } from "./guards";
import { openProjectOf, planOf as planInProject } from "./planOf";

export function registerPlanCommands(ctx: PluginContext, repo: PlanRepo): void {
  const projectOf = (): string => {
    const id = ctx.project.current();
    if (!id) throw new KernelError("NOT_AVAILABLE", "Open a project first.", "Plans belong to a project: open one (project.enter), then retry.");
    return id;
  };
  /** a plan of the OPEN project only (planOf.ts): another project's plan is NOT_FOUND */
  const planOf = (planId: string, cctx?: { ctx?: { projectId?: string } }): Promise<Plan> => planInProject(repo, planId, openProjectOf(ctx, cctx));

  ctx.commands.register(
    {
      name: "plan.list",
      title: "List plans",
      description: "The plans of record of the open project, most recently changed first: title, category, the pinned playbook version, whether the script is confirmed, how many slots and references. Archived plans are left out unless includeArchived — the answer says how many it hid.",
      params: z.object({ includeArchived: z.boolean().optional().describe("also list archived plans (default false)") }),
      result: z.object({
        plans: z.array(PlanSummarySchema),
        total: z.number().int().describe("how many plans this answer lists — all of them; nothing is paged"),
        hiddenArchived: z.number().int().describe("archived plans left out of this answer (pass includeArchived: true to list them)"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ includeArchived }) => {
      const all = await repo.listPlans(projectOf());
      const shown = includeArchived ? all : all.filter((p) => !p.archived);
      const plans = shown.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id)).map(planSummary);
      return { plans, total: plans.length, hiddenArchived: all.length - shown.length };
    },
  );

  ctx.commands.register(
    {
      name: "plan.get",
      title: "Get a plan",
      description: "One plan of record, whole: the script, the references, the slots, the gates, the trust switches and the frozen playbook it is pinned to. include: [\"takes\", \"marks\"] adds its takes and marks, each as a page (offset / limit; total, returned and next say what is left).",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        include: z.array(z.enum(["takes", "marks"])).optional().describe("also answer the plan's takes and / or marks, each as a page, oldest first"),
        offset: z.number().int().min(0).optional().describe("the first take / mark of the page (default 0)"),
        limit: z.number().int().min(1).max(500).optional().describe("takes / marks per page (default 100, at most 500)"),
      }),
      result: z.object({ plan: PlanSchema, takes: pageSchema(TakeSchema).optional(), marks: pageSchema(MarkSchema).optional() }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ planId, include, offset, limit }, cctx) => {
      const plan = await planOf(planId, cctx);
      const out: { plan: Plan; takes?: Page<Take>; marks?: Page<Mark> } = { plan };
      if (include?.includes("takes")) out.takes = pageOf(await repo.takesOf(planId), offset, limit);
      if (include?.includes("marks")) out.marks = pageOf(await repo.marksOf(planId), offset, limit);
      return out;
    },
  );

  ctx.commands.register(
    {
      name: "plan.playbooks",
      title: "List playbooks",
      description: "Every playbook this app knows, each version on its own row (latest = what plan.create pins by default): the ad category, the stages and their gates, the Storyboard groups and the slot kinds with their parts. A playbook is the recipe of one ad category; a plan keeps the version it started with.",
      params: z.object({}),
      result: z.object({ playbooks: z.array(PlaybookSummarySchema), total: z.number().int().describe("how many playbook versions exist — all of them are listed") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    () => {
      const all = allPlaybooks();
      const newest = new Map<string, number>();
      for (const p of all) newest.set(p.id, Math.max(newest.get(p.id) ?? 0, p.version));
      const playbooks = [...all].sort((a, b) => a.id.localeCompare(b.id) || b.version - a.version).map((p) => playbookSummary(p, newest.get(p.id) === p.version));
      return { playbooks, total: playbooks.length };
    },
  );

  ctx.commands.register(
    {
      name: "plan.create",
      risk: "change",
      title: "Create a plan",
      description: "Start the plan of record of one ad in the open project: it pins the playbook version (the newest unless version is given) by keeping a frozen copy, reads the script into sections and lines (from its text with headings, or from structured sections given as they are), and waits at the script gate until a person confirms the script. Returns the new plan's id.",
      params: z.object({
        title: z.string().min(1).describe("the ad's working title"),
        playbookId: z.string().min(1).describe("which playbook (plan.playbooks lists them)"),
        version: z.number().int().min(1).optional().describe("pin this version of the playbook; default the newest"),
        provider: z.string().min(1).optional().describe("the generation provider id for this plan; default the playbook's, else none"),
        script: z
          .object({
            source: z.string().min(1).describe("where the script came from: a file name or a document title — shown at the script gate"),
            text: z.string().default("").describe("the script: headings Hook 1 / H1 / Hook:, Body or B, CTA; a text without headings is all body; one line per sentence. Leave it empty when you give sections"),
            sections: z
              .array(
                z.object({
                  id: z.string().min(1).describe("the section id the slots name (H1, B, P3 …)"),
                  label: z.string().min(1).describe("the section's name, shown in the Storyboard"),
                  kind: z.enum(SECTION_KINDS).describe("hook, body, cta or other"),
                  text: z.string().describe("the section's words, cut into one line per sentence"),
                }),
              )
              .min(1)
              .optional()
              .describe("a STRUCTURED script instead of headings in text: the sections as they are (a kit's own ids stay), each with its words; the first spoken sentence is the line a person confirms"),
          })
          .describe("the script the plan starts from; a person confirms it before anything else happens"),
      }),
      result: z.object({ planId: z.string().describe("the new plan's id") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ title, playbookId, version, provider, script }) => {
      const projectId = projectOf();
      const pb = version !== undefined ? findPlaybook(playbookId, version) : latestPlaybook(playbookId);
      if (!pb) {
        const known = [...new Set(allPlaybooks().map((p) => p.id))].join(", ");
        throw new KernelError("NOT_FOUND", `No playbook "${playbookId}"${version !== undefined ? ` version ${version}` : ""}.`, `Known playbooks: ${known}. plan.playbooks lists every version.`);
      }
      if (title.trim().length === 0) throw new KernelError("BAD_PARAMS", "The title is empty.", "Give the plan a working title.");
      const structured = script.sections !== undefined;
      if (structured ? script.sections!.every((s) => s.text.trim().length === 0) : script.text.trim().length === 0) {
        throw new KernelError("BAD_PARAMS", "The script is empty.", "Pass the script's text in script.text, or its sections with their words in script.sections.");
      }
      const at = Date.now();
      const chosenProvider = provider ?? pb.provider;
      const plan = PlanSchema.parse({
        schema: "plan/1",
        id: newId("plan"),
        projectId,
        title: title.trim(),
        category: pb.category,
        playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
        ...(chosenProvider !== undefined ? { provider: chosenProvider } : {}),
        source: { kind: "new", at },
        script: structured ? scriptFromSections(script.sections!, script.source) : parseScriptText(script.text, script.source),
        gates: { brief: { state: "waiting" } },
        createdAt: at,
        updatedAt: at,
      });
      const stored = await repo.putPlan(plan);
      return { planId: stored.id };
    },
  );

  ctx.commands.register(
    {
      name: "plan.archive",
      risk: "change",
      title: "Archive a plan",
      description: "Hide a plan from the plan list (archived: true) or bring it back (archived: false). Nothing is deleted. A person's decision: refused for agents and plugins.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id"),
        archived: z.boolean().describe("true hides the plan; false shows it again"),
      }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ planId, archived }, cctx) => {
      personOnly(cctx.source, "archive a plan");
      await planOf(planId, cctx); // the open project's own plan, or NOT_FOUND
      await repo.updatePlan(planId, (p) => (p.archived === archived ? null : { ...p, archived }));
      return { ok: true as const };
    },
  );
}
