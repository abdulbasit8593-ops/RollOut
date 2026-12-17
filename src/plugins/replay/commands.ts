/**
 * The replay plugin's commands (namespace `replay`):
 *
 *   replay.status       what the recorded kit folder holds: its items, pictures and clips
 *   replay.newDemoPlan  a new plan made by replay — the kit's own script (brief/script.txt), the
 *                       "B-rolls over a voice-over" playbook, provider `replay` — through plan.create
 *   replay.proposePlan  the kit's b-roll slots (plan/broll/plan_slots.json) proposed for a plan
 *                       through plan.propose, so they are checked like any proposal
 *
 * Replay reaches the production plugin only through its commands (plugins never import each other);
 * with that plugin off, the two plan commands answer NOT_AVAILABLE. The kit is read, never written.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import type { CommandResult } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import { ReferenceSchema, SlotSchema } from "../../kernel/protocol/harness";
import { REPLAY_PROVIDER_ID, loadRecordedKit, replayFs, type RecordedKit, type ReplaySettings } from "./provider";
import { slotsFromKit } from "./recorded";

/** the playbook a demo plan pins: b-rolls over a voice-over */
export const DEMO_PLAYBOOK = "broll-voiceover";

/** a command's value, or its refusal thrown as it came */
function valueOf(r: CommandResult): unknown {
  if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail);
  return r.value;
}

/** the kit's title: project.json's, else the folder's own name */
function kitTitle(kit: RecordedKit): string {
  const t = (kit.project as { title?: unknown } | undefined)?.title;
  return typeof t === "string" && t.trim() ? t.trim() : (kit.root.split("/").pop() ?? kit.root);
}

const PlanRefsSchema = z.object({ plan: z.object({ references: z.array(ReferenceSchema.pick({ id: true, name: true, role: true })) }) });

export function registerReplayCommands(ctx: PluginContext, settings: () => ReplaySettings): void {
  const needPlanCommand = (name: string): void => {
    if (!ctx.commands.has(name)) throw new KernelError("NOT_AVAILABLE", "The production plugin is off.", `Replay makes and proposes plans through ${name}; switch the production plugin on (Settings → Plugins).`);
  };

  ctx.commands.register(
    {
      name: "replay.status",
      title: "Replay: what the recorded kit holds",
      description: "What the replay provider can hand back: the recorded kit folder (Settings → Plugins → Replay) and how many items, pictures and clips it recorded. A missing file, a 4K copy, a cleaned picture and an upload are not counted (no request makes them). Read again from disk on every call.",
      params: z.object({}),
      result: z.object({
        sourcePath: z.string().describe("the recorded kit folder; empty = none is set"),
        items: z.number().int().describe("how many items (slots and pictures) have recorded takes"),
        images: z.number().int().describe("recorded pictures a request can get"),
        videos: z.number().int().describe("recorded clips a request can get"),
        note: z.string().optional().describe("why there is nothing to replay, when there is not"),
      }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async () => {
      const s = settings();
      if (s.sourcePath.trim() === "") return { sourcePath: "", items: 0, images: 0, videos: 0, note: "No recorded kit folder is set: Settings → Plugins → Replay → Recorded kit folder." };
      const kit = await loadRecordedKit(s.sourcePath, { fresh: true });
      const images = kit.recordings.filter((r) => r.kind === "image").length;
      const videos = kit.recordings.length - images;
      return { sourcePath: kit.root, items: new Set(kit.recordings.map((r) => r.item)).size, images, videos, ...(kit.recordings.length === 0 ? { note: "The kit's media.json lists no picture or clip a request could make." } : {}) };
    },
  );

  ctx.commands.register(
    {
      name: "replay.newDemoPlan",
      title: "Replay: start a demo plan",
      description: "Start a plan of record in the open project that the replay provider makes: titled \"Replay · <kit title>\", pinned to the \"B-rolls over a voice-over\" playbook, provider replay, its script the recorded kit's brief/script.txt. It waits at the script gate like any plan (a person confirms the script). Nothing is generated or charged. Returns the plan's id.",
      params: z.object({}),
      result: z.object({ planId: z.string().describe("the new plan's id") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async (_p, cctx) => {
      needPlanCommand("plan.create");
      const kit = await loadRecordedKit(settings().sourcePath);
      const fs = await replayFs();
      const source = `${kit.root}/brief/script.txt`;
      if (!(await fs.exists(source))) throw new KernelError("NOT_FOUND", `The recorded kit ${kit.root} has no brief/script.txt.`, "A demo plan starts from the kit's own script.");
      const text = await fs.readTextFile(source);
      const made = valueOf(await cctx.dispatch("plan.create", { title: `Replay · ${kitTitle(kit)}`, playbookId: DEMO_PLAYBOOK, provider: REPLAY_PROVIDER_ID, script: { source, text } })) as { planId: string };
      return { planId: made.planId };
    },
  );

  ctx.commands.register(
    {
      name: "replay.proposePlan",
      title: "Replay: propose the kit's slots",
      description: "Propose the recorded kit's b-roll slots (plan/broll/plan_slots.json) for a plan, through plan.propose: one b-roll slot per entry, with its section, words, idea, start, seconds, start frame and video prompts, and the plan's reference its ref names. They are checked like any proposal and stored only when no blocking fault is left; the answer is plan.propose's { ok, faults, stored } — and, when they were NOT stored, the slots as built, so a caller can fix what the faults name and hand them to plan.propose. Waits for a person to confirm the script.",
      params: z.object({ planId: z.string().min(1).describe("the plan to propose the slots for (plan.list; replay.newDemoPlan makes one)") }),
      result: z.object({
        ok: z.boolean().describe("true when no blocking fault is left"),
        faults: z.array(z.record(z.string(), z.unknown())).describe("every fault plan.propose found (code, slotId, message …)"),
        stored: z.boolean().describe("true when the slots were stored"),
        slots: z.array(SlotSchema).optional().describe("the slots built from the kit, when they were not stored: fix what the faults name and pass them to plan.propose"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId }, cctx) => {
      needPlanCommand("plan.propose");
      const kit = await loadRecordedKit(settings().sourcePath);
      if (kit.slots === undefined) throw new KernelError("NOT_FOUND", `The recorded kit ${kit.root} has no plan/broll/plan_slots.json.`, "Replay proposes the slots a recorded kit planned; this kit planned none.");
      const got = PlanRefsSchema.safeParse(valueOf(await cctx.dispatch("plan.get", { planId })));
      const references = got.success ? got.data.plan.references : [];
      const slots = slotsFromKit(kit.slots, references);
      if (slots.length === 0) throw new KernelError("NOT_FOUND", `The plan_slots.json of ${kit.root} holds no slot.`, "Each entry needs an id.");
      const out = valueOf(await cctx.dispatch("plan.propose", { planId, slots })) as { ok: boolean; faults: Record<string, unknown>[]; stored: boolean };
      return out.stored ? out : { ...out, slots }; // not stored: the caller gets what to fix in one round
    },
  );
}
