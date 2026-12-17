/**
 * The canvas drawn from the plan and the chain of a take (namespace `plan`; FR-CMP-02, FR-CMP-04):
 *
 *   plan.buildCanvas { planId, section? }  draw (or redraw) the plan's canvases, one per section with slots
 *                                          to draw — every arrow from the typed slots (canvas/build.ts),
 *                                          saved through the builder door (canvas/write.ts)
 *   plan.showTake { takeId }               redraw the take's section, open that canvas, reveal the take's card
 *   plan.takeChain { takeId }              why the take looks the way it does (chain.ts): the slot, the
 *                                          prompt and model, the references, the start frame, the rules in
 *                                          force, the checks that ran and did not run, the notes
 *
 * The rules and the checks come from the knowledge and verify plugins through their commands
 * (`knowledge.rulesFor`, `check.verdicts`, `check.list`); a plugin that is off leaves its part empty and the
 * answer's `unavailable` says so. Kept media (an imported kit's `asset` slots, `extra` takes) is never drawn.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandResult } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { KnowledgeRecordSchema, VerdictSchema, type KnowledgeRecord, type Plan, type Slot, type Take, type Verdict } from "../../kernel/protocol/harness";
import { canvasIndex } from "../../state/canvasIndex";
import { drawsTake, isKeptMedia } from "./canvas/build";
import { createCanvasWriter, KEPT_MEDIA_MESSAGE } from "./canvas/write";
import { TakeChainSchema, takeChain } from "./chain";
import type { PlanRepo } from "./repo";
import { stageOfPart } from "./stages";

const VERDICT_PAGE = 500;

const DrawnCanvasSchema = z.object({
  section: z.string().describe("the script section (or another section of slots, such as an imported kit's cast)"),
  name: z.string().describe("the canvas's name: <plan title> · <section label> (plan)"),
  canvasId: z.string().describe("the canvas (workspace.switchCanvas opens it)"),
  nodes: z.number().int().describe("how many cards it holds"),
  edges: z.number().int().describe("how many arrows it holds"),
  created: z.boolean().describe("true when a new canvas was made for the section"),
  redrawn: z.boolean().describe("false when the canvas already was the plan's drawing (nothing was written)"),
});

export function registerCanvasCommands(ctx: PluginContext, repo: PlanRepo): void {
  const writer = createCanvasWriter({
    repo,
    project: () => ctx.project.current(),
    activeRuns: () => ctx.kernel.getRuns().active,
  });

  const projectOf = (): string => {
    const id = ctx.project.current();
    if (!id) throw new KernelError("NOT_AVAILABLE", "Open a project first.", "Plans belong to a project: open one (project.enter), then retry.");
    return id;
  };
  /** the plan, slot and take a takeId names (searched in the open project's plans) */
  const locate = async (takeId: string): Promise<{ plan: Plan; slot: Slot; take: Take }> => {
    for (const plan of await repo.listPlans(projectOf())) {
      const take = (await repo.takesOf(plan.id)).find((t) => t.id === takeId);
      if (!take) continue;
      const slot = plan.slots.find((s) => s.id === take.slotId);
      if (!slot) throw new KernelError("NOT_FOUND", `The take "${takeId}" names slot "${take.slotId}", which the plan no longer has.`, "plan.get shows the plan's slots.");
      return { plan, slot, take };
    }
    throw new KernelError("NOT_FOUND", `No take "${takeId}" in the open project's plans.`, "plan.get { include: [\"takes\"] } lists a plan's takes.");
  };
  /** a command's answer, or its refusal re-thrown with the same code */
  const must = (r: CommandResult): unknown => {
    if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail);
    return r.value;
  };

  ctx.commands.register(
    {
      name: "plan.buildCanvas",
      title: "Draw the plan on canvases",
      description:
        "Draw the plan on canvases: one canvas per script section that has slots to draw (or only the section given), named \"<plan title> · <section> (plan)\". Every card and arrow comes from the plan: a row per slot with its references, an image generator, the picture takes, a video generator and its takes; the references feed the image generator, the approved start frame (else the pick) feeds the video generator, an avatar line's master (else cast) reference is its first frame. A canvas drawn from a plan refuses cards and arrows added by hand (DERIVED_CANVAS): change the plan, then build again. A redraw keeps the cards a person moved and what the canvas learned about each file; the same drawing is not written again. Kept media (an imported kit's uploads and copies) is never drawn. BUSY while a card on the canvas has a live run.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        section: z.string().min(1).optional().describe("only this section (a script section id such as H1 or B); default every section with slots to draw"),
      }),
      result: z.object({
        canvases: z.array(DrawnCanvasSchema).describe("one per section drawn, in script order"),
        skipped: z.array(z.object({ section: z.string(), why: z.string() })).describe("sections that were not drawn, with why"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ planId, section }) => writer.buildCanvases(planId, section),
  );

  ctx.commands.register(
    {
      name: "plan.showTake",
      title: "Show a take on the canvas",
      description:
        "Open the canvas drawn from the take's section of the plan (drawn again first, so it is current) and reveal the take's card there: the Canvas tab shows, the view centres on the card and selects it. Kept media (an imported kit's uploads and copies) is not on any canvas and a take with no file is not drawn: both are refused (REJECTED). Returns the canvas and the card.",
      params: z.object({ takeId: z.string().min(1).describe("the take to show (plan.get lists the takes)") }),
      result: z.object({ canvasId: z.string().describe("the canvas now open"), nodeId: z.string().describe("the take's card on it") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ takeId }) => {
      const { plan, slot, take } = await locate(takeId);
      if (isKeptMedia(plan, slot, take)) throw new KernelError("REJECTED", KEPT_MEDIA_MESSAGE, "plan.takeChain says what made it; the Storyboard shows it.");
      if (!drawsTake(plan, take)) throw new KernelError("REJECTED", `The take ${take.id} has no file (${take.status}): it is not drawn on the canvas.`, "plan.takeChain says what made it; the Storyboard shows it.");
      let canvasId: string;
      try {
        canvasId = (await writer.buildCanvases(plan.id, slot.section)).canvases[0]!.canvasId;
      } catch (e) {
        // a busy canvas is not drawn again — but a card already on it can still be shown
        if (!(e instanceof KernelError) || e.code !== "BUSY") throw e;
        const drawing = await writer.existingDrawing(plan, slot.section);
        if (!drawing?.nodes.some((n) => (n.data as { takeId?: unknown }).takeId === take.id)) throw e;
        canvasId = drawing.canvasId;
      }
      must(await ctx.commands.dispatch("workspace.switchCanvas", { canvasId }));
      const nodeId = canvasIndex.current().nodes.find((n) => (n.data as { takeId?: unknown }).takeId === take.id)?.id;
      if (!nodeId) throw new KernelError("NOT_FOUND", `The take ${take.id} is not on the canvas drawn from its section.`, "Build the canvas again (plan.buildCanvas).");
      must(await ctx.commands.dispatch("view.revealNode", { nodeId }));
      return { canvasId, nodeId };
    },
  );

  /** the take's verdicts, page by page; null when the verify plugin is off or could not answer */
  const verdictsOf = async (planId: string, takeId: string): Promise<Verdict[] | null> => {
    if (!ctx.commands.has("check.verdicts")) return null;
    const out: Verdict[] = [];
    for (let offset = 0; ; ) {
      const r = await ctx.commands.dispatch("check.verdicts", { planId, takeIds: [takeId], offset, limit: VERDICT_PAGE });
      if (!r.ok) return null;
      const page = r.value as { items?: unknown; next?: { offset: number } | null };
      const items = z.array(VerdictSchema).safeParse(page.items);
      if (!items.success) return null;
      out.push(...items.data);
      if (!page.next) return out;
      offset = page.next.offset;
    }
  };
  const checksKnown = async (): Promise<string[] | null> => {
    if (!ctx.commands.has("check.list")) return null;
    const r = await ctx.commands.dispatch("check.list", {});
    const checks = r.ok ? (r.value as { checks?: { id?: unknown }[] }).checks : undefined;
    return Array.isArray(checks) ? checks.flatMap((c) => (typeof c.id === "string" ? [c.id] : [])) : null;
  };
  const rulesFor = async (plan: Plan, slot: Slot, take: Take): Promise<KnowledgeRecord[] | null> => {
    if (!ctx.commands.has("knowledge.rulesFor")) return null;
    const stage = stageOfPart(plan.playbook.frozen, slot.kind, take.part);
    const r = await ctx.commands.dispatch("knowledge.rulesFor", {
      project: plan.projectId,
      ...(plan.brand !== undefined ? { brand: plan.brand } : {}),
      category: plan.category,
      ...(plan.provider !== undefined ? { provider: plan.provider } : {}),
      ...(take.model !== undefined ? { model: take.model } : {}),
      ...(stage !== undefined ? { stage } : {}),
    });
    const rules = z.array(KnowledgeRecordSchema).safeParse(r.ok ? (r.value as { rules?: unknown }).rules : undefined);
    return rules.success ? rules.data : null;
  };

  ctx.commands.register(
    {
      name: "plan.takeChain",
      title: "Why a take looks this way",
      description:
        "The chain of one take, in one answer: the slot it was made for (words, idea, why), the prompt, model, settings, cost and run that made it, the slot's references with their roles and whether the take used each, the start frame it was made from (and whether it is approved), the active rules in force for its part (knowledge.rulesFor), the checks that ran (the latest verdict of each) and the ones that did not run with why, and every decision and note about it. unavailable says what could not be read (a plugin that is off).",
      params: z.object({ takeId: z.string().min(1).describe("the take (plan.get lists the takes)") }),
      result: TakeChainSchema.extend({ unavailable: z.array(z.string()).describe("what this answer could not read (the knowledge or verify plugin is off); empty = complete") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ takeId }) => {
      const { plan, slot, take } = await locate(takeId);
      const [takes, marks, verdicts, known, rules] = await Promise.all([repo.takesOf(plan.id), repo.marksOf(plan.id), verdictsOf(plan.id, take.id), checksKnown(), rulesFor(plan, slot, take)]);
      const unavailable: string[] = [];
      if (rules === null) unavailable.push("rules: the knowledge plugin is off or did not answer (knowledge.rulesFor)");
      if (verdicts === null || known === null) unavailable.push("checks: the verify plugin is off or did not answer (check.verdicts, check.list)");
      return { ...takeChain({ plan, take, takes, marks, verdicts: verdicts ?? [], rules: rules ?? [], checksKnown: known }), unavailable };
    },
  );
}
