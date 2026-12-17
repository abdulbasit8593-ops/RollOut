/**
 * The stage rules of the plan of record (pure: no store, no DOM, no clock).
 *
 * - The `brief` gate passes only through a person confirming the script;
 *   the `plan` gate must be passed before anything is made. Those two BLOCK
 *   generation (`canMake`). Every later gate is a CHECKPOINT: passing records
 *   the person's yes and lists its blockers (slots whose parts of that stage
 *   have no approved take).
 * - The current stage is the first stage (playbook order) whose gate is not
 *   passed.
 * - A part's state: nothing · in-progress · to-review · picked · approved ·
 *   redo. The latest mark wins; a `clear` mark goes back to the take-based
 *   state; notes and answers never change a state.
 * - A part WAITS FOR A PERSON once an agent made its repairs of it (the
 *   playbook's `repairs`, default 2) since a person last marked it, or while
 *   the slot's `needsPerson` flag stands (`waitsForPerson`): an agent may not
 *   make it then; any mark of a person's hands it back.
 */
import { partSpecOf, slotKindOf, type Mark, type PartKind, type Playbook, type Plan, type Slot, type Take } from "../../kernel/protocol/harness";

export const BRIEF_STAGE = "brief";
export const PLAN_STAGE = "plan";

export const PART_STATES = ["nothing", "in-progress", "to-review", "picked", "approved", "redo"] as const;
export type PartState = (typeof PART_STATES)[number];
export type StageState = "passed" | "current" | "waiting" | "todo";
export interface StageRow {
  id: string;
  label: string;
  gate: boolean;
  state: StageState;
  /** why this gate cannot honestly be passed yet; empty = nothing in the way */
  blockers: string[];
}
export interface StageViewResult {
  current: string;
  stages: StageRow[];
}

/** The stage that makes this part of a slot of this kind (undefined when the playbook has no such part). */
export function stageOfPart(playbook: Playbook, slotKind: string, part: PartKind): string | undefined {
  return partSpecOf(playbook, slotKind, part)?.stage;
}

/** True when a person confirmed the script (the brief gate's own fact). */
export function scriptConfirmed(plan: Plan): boolean {
  return plan.script.confirmedAt !== undefined;
}

/** The sentence every refusal at the script gate uses; null once the script is confirmed. */
export function scriptGateReason(plan: Plan): string | null {
  if (scriptConfirmed(plan)) return null;
  return `Waiting for a person to confirm the script: ${plan.script.source} — "${plan.script.firstLine}"`;
}

const markIsState = (m: Mark): boolean => m.kind === "approve" || m.kind === "pick" || m.kind === "redo" || m.kind === "reject" || m.kind === "clear";

/** The mark that decides a (slot, part): the latest one that can change a state (input order breaks a tie on `at`). */
export function latestStateMark(marks: readonly Mark[], slotId: string, part: PartKind): Mark | undefined {
  let best: Mark | undefined;
  for (const m of marks) {
    if (m.slotId !== slotId || m.part !== part || !markIsState(m)) continue;
    if (!best || m.at >= best.at) best = m;
  }
  return best;
}

export function partStateOf(plan: Plan, slot: Slot, part: PartKind, takes: readonly Take[], marks: readonly Mark[], liveSlotIds?: ReadonlySet<string> | readonly string[]): PartState {
  void plan;
  const mine = takes.filter((t) => t.slotId === slot.id && t.part === part && t.status === "arrived");
  const latest = latestStateMark(marks, slot.id, part);
  if (latest?.kind === "approve") return "approved";
  const live = liveSlotIds ? (Array.isArray(liveSlotIds) ? liveSlotIds.includes(slot.id) : (liveSlotIds as ReadonlySet<string>).has(slot.id)) : false;
  if (live) return "in-progress";
  if (latest?.kind === "redo" || latest?.kind === "reject") return "redo";
  if (latest?.kind === "pick") return "picked";
  if (mine.length === 0) return "nothing";
  return "to-review";
}

/** What keeps a gate from being honestly passed — a list of short sentences; empty = nothing. */
export function blockersOf(plan: Plan, stage: string, takes: readonly Take[], marks: readonly Mark[]): string[] {
  if (stage === BRIEF_STAGE) return scriptConfirmed(plan) ? [] : [scriptGateReason(plan)!];
  if (stage === PLAN_STAGE) return plan.slots.length === 0 ? ["The plan has no slots yet."] : [];
  const out: string[] = [];
  for (const slot of [...plan.slots].sort((a, b) => a.order - b.order)) {
    const kind = slotKindOf(plan.playbook.frozen, slot.kind);
    if (!kind) continue;
    for (const spec of kind.parts) {
      if (spec.stage !== stage || spec.kind === "extra") continue;
      const st = partStateOf(plan, slot, spec.kind, takes, marks);
      if (st !== "approved") out.push(`Slot ${slot.id}: the ${spec.kind} is ${st === "nothing" ? "not made yet" : st === "to-review" ? "waiting for review" : st === "picked" ? "picked, not approved" : st === "redo" ? "sent back" : "being made"}.`);
    }
  }
  return out;
}

export function stageView(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): StageViewResult {
  const stages = plan.playbook.frozen.stages;
  const passed = (id: string) => plan.gates[id]?.state === "passed";
  let current = stages.find((s) => !passed(s.id))?.id;
  if (current === undefined) current = stages[stages.length - 1]!.id; // everything passed (an imported kit): the last stage
  const rows: StageRow[] = stages.map((s) => {
    let state: StageState;
    if (passed(s.id)) state = "passed";
    else if (s.id === current) state = plan.gates[s.id]?.state === "waiting" ? "waiting" : "current";
    else state = plan.gates[s.id]?.state === "waiting" ? "waiting" : "todo";
    return { id: s.id, label: s.label, gate: s.gate, state, blockers: state === "passed" ? [] : blockersOf(plan, s.id, takes, marks) };
  });
  return { current, stages: rows };
}

/** May this part of this slot be made now? Only the brief and plan gates and a part's `after` parts stand in the way. */
export function canMake(plan: Plan, slotId: string, part: PartKind, takes: readonly Take[], marks: readonly Mark[]): { ok: true } | { ok: false; reason: string } {
  const script = scriptGateReason(plan);
  if (script) return { ok: false, reason: script };
  if (plan.readOnly) return { ok: false, reason: "This plan is read-only (an imported kit): nothing can be made for it." };
  if (plan.gates[PLAN_STAGE]?.state !== "passed") return { ok: false, reason: "Waiting for a person to pass the plan gate: nothing is made before they say the plan is right." };
  const slot = plan.slots.find((s) => s.id === slotId);
  if (!slot) return { ok: false, reason: `No slot "${slotId}" in this plan.` };
  const spec = partSpecOf(plan.playbook.frozen, slot.kind, part);
  if (!spec) return { ok: false, reason: `A ${slot.kind} slot makes no ${part} (slot ${slot.id}).` };
  for (const before of spec.after) {
    if (partStateOf(plan, slot, before, takes, marks) !== "approved") return { ok: false, reason: `No ${part} from a ${before} a person has not approved (slot ${slot.id}).` };
  }
  return { ok: true };
}

/** When a PERSON last marked this part of this slot (any mark a person made: approve, pick, redo, reject, clear …); undefined = never. */
export function lastPersonMarkAt(marks: readonly Mark[], slotId: string, part: PartKind): number | undefined {
  let at: number | undefined;
  for (const m of marks) if (m.slotId === slotId && m.part === part && m.by === "person" && (at === undefined || m.at > at)) at = m.at;
  return at;
}

/** how many repairs an agent may make of a part before the slot waits for a person, when the playbook does not say */
export const DEFAULT_REPAIRS = 2;

/** the agent's repair limit of a slot's part: the playbook's `repairs` for the part, else DEFAULT_REPAIRS */
export function repairLimitOf(plan: Plan, slot: Slot, part: PartKind): number {
  return partSpecOf(plan.playbook.frozen, slot.kind, part)?.repairs ?? DEFAULT_REPAIRS;
}

const byPerson = (t: Take): boolean => t.madeBy?.source === "ui" || t.madeBy?.source === "keyboard";

/** the repair takes of a slot's part made since a PERSON last marked the part (every repair when no person ever did) */
export function repairsSince(takes: readonly Take[], marks: readonly Mark[], slotId: string, part: PartKind): Take[] {
  const since = lastPersonMarkAt(marks, slotId, part);
  return takes.filter((t) => t.slotId === slotId && t.part === part && t.repair !== undefined && (since === undefined || t.createdAt >= since));
}

/** the repairs an AGENT asked for since a person last marked the part — a repair whose maker is not known counts too, a person's never */
export function agentRepairsSince(takes: readonly Take[], marks: readonly Mark[], slotId: string, part: PartKind): Take[] {
  return repairsSince(takes, marks, slotId, part).filter((t) => !byPerson(t));
}

/** the slot's stored `needsPerson` flag for the part, set after the agent's last repair failed and not yet answered by a person's mark */
export function flaggedForPerson(slot: Slot, part: PartKind, marks: readonly Mark[]): boolean {
  const flag = slot.needsPerson?.find((f) => f.part === part);
  if (!flag) return false;
  const seen = lastPersonMarkAt(marks, slot.id, part);
  return seen === undefined || seen < flag.at;
}

/**
 * Does this part of the slot wait for a person (FR-CHK-10)? Yes once an agent made its repairs of the part since a
 * person last marked it (`agentRepairsSince` ≥ the limit) — at once, whatever the last repair's verdict — or while the
 * slot's stored flag stands. An agent may not make the part then (plan.repair, plan.generate); a person may, and any
 * mark of theirs on the part hands it back.
 */
export function waitsForPerson(plan: Plan, slot: Slot, part: PartKind, takes: readonly Take[], marks: readonly Mark[]): boolean {
  return flaggedForPerson(slot, part, marks) || agentRepairsSince(takes, marks, slot.id, part).length >= repairLimitOf(plan, slot, part);
}
