/**
 * The chain of a take (FR-CMP-04) — PURE: why one take looks the way it does, in one answer.
 *
 *   slot          what the slot wants: its words, idea, why and kind
 *   take          what made it: prompt, model, settings, cost, run, where it came from
 *   references    the slot's references with the role they play there, and whether the take's record names
 *                 each as used; a reference the take used that the slot no longer lists is added (used)
 *   startFrame    the start frame it was made from: the frame take its record names (`refsUsed`), else —
 *                 for a part made after a start frame — the slot's chosen frame (approved, else the standing
 *                 pick); `approved` = a person (or trust) approved that frame
 *   rulesInForce  the ACTIVE rules that bear on this part: a rule bound to other parts, another slot kind or
 *                 another stage's guidance is left out (the caller passes `knowledge.rulesFor`'s answer)
 *   checksRan     the latest verdict of each check on this take that really ran (PASS, FAIL or UNSURE)
 *   checksNotRun  every check the playbook names for this part with no verdict, and every NOT_CHECKED one,
 *                 each with why — a check that did not run never reads as passed
 *   notes         every decision about this take, and the part's clears, oldest first
 *
 * `checksKnown` is the verify plugin's check ids (`check.list`); null = the verify plugin is off.
 */
import { z } from "zod";
import { CHECK_ANSWERS, MARK_BY, MARK_KINDS, PartKindSchema, RefRoleSchema, TakeSchema, partSpecOf, slotKindOf, type KnowledgeRecord, type Mark, type PartKind, type Plan, type Take, type Verdict } from "../../kernel/protocol/harness";
import { chosenTake } from "./canvas/build";
import { latestStateMark, stageOfPart } from "./stages";
import { expectsOf, verdictOfTake } from "./verdicts";

export const TakeChainSchema = z.object({
  planId: z.string().describe("the plan the take belongs to"),
  slot: z
    .object({ id: z.string(), words: z.string().describe("the script words the slot covers"), idea: z.string().describe("what we want, in plain words"), why: z.string(), kind: z.string().describe("the slot kind id") })
    .describe("the slot the take was made for"),
  part: PartKindSchema.describe("the part the take is"),
  take: z
    .object({
      id: z.string(),
      n: z.number().int().describe("the take's number within its slot and part"),
      prompt: z.string().optional(),
      model: z.string().optional().describe("the app model id"),
      settings: z.record(z.string(), z.unknown()),
      cost: TakeSchema.shape.cost,
      runId: z.string().optional().describe("the run that made it"),
      source: TakeSchema.shape.source.describe("kit, replay, provider or upload"),
    })
    .describe("what made the take"),
  references: z.array(z.object({ id: z.string(), name: z.string(), role: RefRoleSchema, used: z.boolean().describe("the take's record names this reference as used") })).describe("the slot's references, then any other reference the take used"),
  startFrame: z.object({ takeId: z.string(), approved: z.boolean().describe("a person (or trust) approved this frame") }).optional().describe("the start frame the take was made from"),
  rulesInForce: z.array(z.object({ id: z.string(), title: z.string(), binding: z.string().describe("default, refusal, check, gate or guidance") })).describe("the active rules that bear on this part"),
  checksRan: z.array(z.object({ checkId: z.string(), answer: z.enum(CHECK_ANSWERS), summary: z.string() })).describe("the latest verdict of every check that ran on this take"),
  checksNotRun: z.array(z.object({ checkId: z.string(), why: z.string() })).describe("the checks that did not run on this take, with why"),
  notes: z.array(z.object({ kind: z.enum(MARK_KINDS), by: z.enum(MARK_BY), note: z.string().optional(), at: z.number() })).describe("every decision about this take, oldest first"),
});
export type TakeChain = z.infer<typeof TakeChainSchema>;

export interface TakeChainInput {
  plan: Plan;
  take: Take;
  takes: readonly Take[];
  marks: readonly Mark[];
  verdicts: readonly Verdict[];
  rules: readonly KnowledgeRecord[];
  /** the check ids the verify plugin knows; null = the verify plugin is off */
  checksKnown: readonly string[] | null;
}

/** Does an active rule bear on this part of this slot kind, in this stage? (blanks naming other parts or kinds do not) */
function bearsOn(rule: KnowledgeRecord, slotKind: string, part: PartKind, stage: string | undefined): boolean {
  const b = rule.binding;
  if (b.stage !== undefined && stage !== undefined && b.stage !== stage) return false;
  const blanks = b.blanks as Record<string, unknown>;
  switch (b.ruleKind) {
    case "prompt.forbids":
    case "prompt.maxWords":
      return !Array.isArray(blanks.parts) || blanks.parts.includes(part);
    case "slot.requiresRole":
      return typeof blanks.slotKind !== "string" || blanks.slotKind === slotKind;
    case "part.requiresApproved":
      return typeof blanks.part !== "string" || blanks.part === part;
    default:
      return true;
  }
}

/** the start frame a take was made from (see the header) */
function startFrameOf(o: TakeChainInput, slotKind: string): TakeChain["startFrame"] {
  const { take, takes, marks } = o;
  const approvedFrame = (slotId: string): string | undefined => {
    const m = latestStateMark(marks, slotId, "frame");
    return m?.kind === "approve" ? m.takeId : undefined;
  };
  for (const id of take.refsUsed) {
    const t = takes.find((x) => x.id === id);
    if (t?.part === "frame") return { takeId: t.id, approved: approvedFrame(t.slotId) === t.id };
  }
  const spec = partSpecOf(o.plan.playbook.frozen, slotKind, take.part);
  if (!spec?.after.includes("frame")) return undefined;
  return chosenTake(marks, take.slotId, "frame");
}

function whyNotRun(take: Take, checkId: string, known: readonly string[] | null): string {
  if (take.status !== "arrived") return `The take has no file (${take.status}).`;
  if (known === null) return "The checks plugin (verify) is off.";
  if (!known.includes(checkId)) return `No check called "${checkId}" is installed.`;
  return "It has not run on this take yet.";
}

export function takeChain(o: TakeChainInput): TakeChain {
  const { plan, take } = o;
  const pb = plan.playbook.frozen;
  const slot = plan.slots.find((s) => s.id === take.slotId);
  const slotKind = slot?.kind ?? "";
  const stage = stageOfPart(pb, slotKind, take.part);

  // the references: the slot's (with the role they play there), then any other the take used
  const refsById = new Map(plan.references.map((r) => [r.id, r]));
  const used = new Set(take.refsUsed);
  const references: TakeChain["references"] = [];
  const seen = new Set<string>();
  for (const r of slot?.refs ?? []) {
    const ref = refsById.get(r.refId);
    if (!ref || seen.has(ref.id)) continue;
    seen.add(ref.id);
    references.push({ id: ref.id, name: ref.name, role: r.role, used: used.has(ref.id) });
  }
  for (const id of take.refsUsed) {
    const ref = refsById.get(id);
    if (!ref || seen.has(id)) continue;
    seen.add(id);
    references.push({ id, name: ref.name, role: ref.role, used: true });
  }

  // the checks: the latest verdict per check on THIS take (a known example is not a take; a check of another file than
  // the take's own copy, or one judged against other expectations than the plan's for it today, never stands for it —
  // verdicts.ts)
  const latest = new Map<string, Verdict>();
  const expectedNow = expectsOf(plan, o.takes.some((t) => t.id === take.id) ? o.takes : [...o.takes, take], o.marks).get(take.id);
  for (const v of o.verdicts) {
    if (v.takeId !== take.id || v.exampleId || !verdictOfTake(v, take, expectedNow)) continue;
    const prev = latest.get(v.checkId);
    if (!prev || v.at >= prev.at) latest.set(v.checkId, v);
  }
  const expected = partSpecOf(pb, slotKind, take.part)?.checks ?? [];
  const checksRan: TakeChain["checksRan"] = [];
  const checksNotRun: TakeChain["checksNotRun"] = [];
  for (const checkId of [...expected, ...[...latest.keys()].filter((c) => !expected.includes(c))]) {
    const v = latest.get(checkId);
    if (v && v.answer !== "NOT_CHECKED") checksRan.push({ checkId, answer: v.answer, summary: v.summary });
    else checksNotRun.push({ checkId, why: v ? `NOT CHECKED: ${v.summary}` : whyNotRun(take, checkId, o.checksKnown) });
  }

  const notes = o.marks
    .filter((m) => m.takeId === take.id || (!m.takeId && m.slotId === take.slotId && m.part === take.part))
    .sort((a, b) => a.at - b.at) // stable: equal times keep their stored order
    .map((m) => ({ kind: m.kind, by: m.by, ...(m.note ? { note: m.note } : {}), at: m.at }));

  const startFrame = slotKindOf(pb, slotKind) ? startFrameOf(o, slotKind) : undefined;
  return {
    planId: plan.id,
    slot: { id: take.slotId, words: slot?.words ?? "", idea: slot?.idea ?? "", why: slot?.why ?? "", kind: slotKind },
    part: take.part,
    take: {
      id: take.id,
      n: take.n,
      ...(take.prompt !== undefined ? { prompt: take.prompt } : {}),
      ...(take.model !== undefined ? { model: take.model } : {}),
      settings: take.settings,
      ...(take.cost ? { cost: take.cost } : {}),
      ...(take.runId !== undefined ? { runId: take.runId } : {}),
      source: take.source,
    },
    references,
    ...(startFrame ? { startFrame } : {}),
    rulesInForce: o.rules.filter((r) => r.kind === "rule" && r.status === "active" && bearsOn(r, slotKind, take.part, stage)).map((r) => ({ id: r.id, title: r.title, binding: r.binding.kind })),
    checksRan,
    checksNotRun,
    notes,
  };
}
