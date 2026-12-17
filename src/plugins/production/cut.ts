/**
 * The first cut (namespace `plan`): the approved takes of a plan's TIMED
 * slots, end to end on a new Studio timeline.
 *
 * `cutPlan` (pure) chooses them: the timed slots in script order — the hook
 * sections first, then the body, the CTA and the rest, each section in the
 * order the script lists it, its slots by their `order` (a slot whose section
 * the script does not list comes after them, still by `order`); for each, the
 * approved take of the slot kind's LAST part (a b-roll's video, an avatar
 * line's take) — the latest decision-mark must be an approval and its take
 * must have arrived. A slot without one is skipped and named. A clip plays as
 * long as its slot's words (`seconds`), never longer than the take itself.
 *
 * `plan.cut` waits for the `videos` gate (C7: a person says the videos are
 * right first), then hands the clips to the Studio through
 * `studio.createSequenceFromMedia` (plugins never import each other) and opens
 * the new timeline.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { slotKindOf, type Mark, type Plan, type Slot, type Take } from "../../kernel/protocol/harness";
import type { MediaHandle } from "../../kernel/protocol/media";
import { openProjectOf, planOf } from "./planOf";
import type { PlanRepo } from "./repo";
import { latestStateMark } from "./stages";

/** the stage whose gate a person passes before the first cut */
export const CUT_AFTER_STAGE = "videos";

export interface CutClip {
  slotId: string;
  takeId: string;
  handle: MediaHandle;
  kind: "video" | "image" | "audio";
  /** the clip's name on the timeline: the slot id and the start of its words */
  label: string;
  /** seconds on the timeline: the slot's seconds, never more than the take's own length */
  durationSec?: number;
  /** the take's stored poster (a video's picture on the timeline tile), when its maker kept one */
  posterKey?: string;
}

const SECTION_RANK: Record<string, number> = { hook: 0, body: 1, cta: 2, other: 3 };

const labelOf = (slot: Slot): string => {
  const words = slot.words.trim().replace(/\s+/g, " ");
  return words ? `${slot.id} · ${words.length > 40 ? `${words.slice(0, 39)}…` : words}` : slot.id;
};

/** The clips of the first cut, in script order, and the timed slots skipped for want of an approved take. */
export function cutPlan(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): { clips: CutClip[]; skipped: string[] } {
  const pb = plan.playbook.frozen;
  const rankOf = new Map<string, number>();
  plan.script.sections
    .map((s, i) => ({ id: s.id, kind: SECTION_RANK[s.kind] ?? 3, i }))
    .sort((a, b) => a.kind - b.kind || a.i - b.i)
    .forEach((s, k) => rankOf.set(s.id, k));
  const rank = (slot: Slot): number => rankOf.get(slot.section) ?? rankOf.size;
  const timed = plan.slots.filter((s) => slotKindOf(pb, s.kind)?.timed === true).sort((a, b) => rank(a) - rank(b) || a.order - b.order || a.id.localeCompare(b.id));
  const byId = new Map(takes.map((t) => [t.id, t]));
  const clips: CutClip[] = [];
  const skipped: string[] = [];
  for (const slot of timed) {
    const parts = slotKindOf(pb, slot.kind)!.parts.filter((p) => p.kind !== "extra");
    const last = parts[parts.length - 1]?.kind;
    const mark = last ? latestStateMark(marks, slot.id, last) : undefined;
    const take = mark?.kind === "approve" && mark.takeId ? byId.get(mark.takeId) : undefined;
    if (!take || take.status !== "arrived" || !take.handle) {
      skipped.push(slot.id);
      continue;
    }
    const words = slot.seconds !== undefined && slot.seconds > 0 ? slot.seconds : undefined;
    const own = take.durationSec !== undefined && take.durationSec > 0 ? take.durationSec : undefined;
    const durationSec = words !== undefined && own !== undefined ? Math.min(words, own) : (words ?? own);
    const posterKey = typeof take.settings.posterKey === "string" && take.settings.posterKey ? take.settings.posterKey : undefined;
    clips.push({ slotId: slot.id, takeId: take.id, handle: take.handle, kind: take.kind, label: labelOf(slot), ...(durationSec !== undefined ? { durationSec } : {}), ...(posterKey ? { posterKey } : {}) });
  }
  return { clips, skipped };
}

/** The first cut's clips (see cutPlan). */
export function cutList(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): CutClip[] {
  return cutPlan(plan, takes, marks).clips;
}

export function registerCutCommand(ctx: PluginContext, repo: PlanRepo): void {
  ctx.commands.register(
    {
      name: "plan.cut",
      risk: "change",
      title: "Make the first cut",
      description: "Lay the plan's approved takes end to end on a NEW Studio timeline and open it: the timed slots in script order (hooks first, then the body), for each the approved take of its last part (a b-roll's video), as long as the slot's words. A slot without an approved take is skipped and named in the answer. Refused (NOT_READY) until a person passed the videos gate. Returns the new sequence's id.",
      params: z.object({
        planId: z.string().min(1).describe("the plan id (plan.list)"),
        name: z.string().min(1).max(200).optional().describe('the timeline\'s name; default "<plan title> · first cut"'),
      }),
      result: z.object({
        sequenceId: z.string().describe("the new Studio timeline (studio.getTimeline reads it)"),
        clips: z.number().int().describe("how many clips it holds"),
        skipped: z.array(z.string()).describe("the timed slots left out: none of their last part's takes is approved"),
      }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ planId, name }, cctx) => {
      const plan = await planOf(repo, planId, openProjectOf(ctx, cctx)); // the open project's plan only
      const gate = plan.playbook.frozen.stages.find((s) => s.id === CUT_AFTER_STAGE);
      if (gate && plan.gates[gate.id]?.state !== "passed") {
        throw new KernelError("NOT_READY", `The ${gate.label} gate is not passed yet: the first cut waits for a person's yes on the videos.`, "A person passes it (plan.passGate) once the videos are approved; plan.stage shows what is still waiting.");
      }
      const { clips, skipped } = cutPlan(plan, await repo.takesOf(planId), await repo.marksOf(planId));
      if (clips.length === 0) throw new KernelError("NOT_READY", "Nothing to cut: no timed slot has an approved take of its last part.", skipped.length ? `Waiting: ${skipped.slice(0, 20).join(", ")}${skipped.length > 20 ? ` and ${skipped.length - 20} more` : ""}.` : "The plan has no timed slot.");
      if (!ctx.commands.has("studio.createSequenceFromMedia")) throw new KernelError("NOT_AVAILABLE", "The Studio plugin is off.", "The first cut is a Studio timeline; switch the Studio plugin on (Settings → Plugins).");
      const r = await cctx.dispatch("studio.createSequenceFromMedia", {
        name: name ?? `${plan.title} · first cut`,
        clips: clips.map((c) => ({ handle: c.handle, kind: c.kind, label: c.label, ...(c.durationSec !== undefined ? { durationSec: c.durationSec } : {}), ...(c.posterKey ? { posterKey: c.posterKey } : {}) })),
        open: true,
      });
      if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail);
      const made = r.value as { sequenceId: string };
      return { sequenceId: made.sequenceId, clips: clips.length, skipped };
    },
  );
}
