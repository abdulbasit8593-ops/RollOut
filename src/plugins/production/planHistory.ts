/**
 * Undo for plan edits. The Storyboard's Ctrl+Z asks the history provider
 * "plan"; it keeps, per plan, a past and a future of `{ slots, references }`
 * snapshots IN MEMORY (50 deep — a plan is stored, its undo is a session's
 * convenience). `plan.propose` and `plan.patch` record a snapshot pair each;
 * undo and redo write the plan back through the repo (which announces
 * `plan.changed`).
 *
 * Which plan Ctrl+Z means: the one the Storyboard shows (`setActivePlan`),
 * else the one edited last.
 *
 * Only a PERSON undoes or redoes a plan edit (source ui / keyboard, which
 * history.undo / history.redo pass on): the write below goes straight to the
 * repo — no refusal of rewrites, no gate re-opened — so an agent's undo / redo
 * is FORBIDDEN and changes nothing; an agent changes a plan with plan.patch.
 */
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";
import type { Plan, Reference, Slot } from "../../kernel/protocol/harness";
import { registerHistoryProvider, type HistoryAsk } from "../../kernel/registry/history";
import { carryAppFlags } from "./planOps";
import type { PlanRepo } from "./repo";

export interface PlanSnapshot {
  slots: Slot[];
  references: Reference[];
}

export const HISTORY_DEPTH = 50;

/** the refusal of an undo / redo that is not a person's */
export const PERSON_UNDO_MESSAGE = "Only a person can undo or redo a plan edit; an agent changes a plan with plan.patch.";

/** a person's undo / redo passes; anyone else (an agent, a plugin, a recipe, no source at all) is FORBIDDEN, before anything moves */
function personAsks(ask: HistoryAsk | undefined): void {
  const source: CommandSource | undefined = ask?.source;
  if (source === "ui" || source === "keyboard") return;
  throw new KernelError("FORBIDDEN", PERSON_UNDO_MESSAGE, "Undo and redo write the plan straight back, past the checks and the gates; plan.patch changes it with both.");
}

interface Stacks {
  past: PlanSnapshot[];
  future: PlanSnapshot[];
  /** what the plan holds now, as far as this history knows */
  cur: PlanSnapshot;
}

const stacks = new Map<string, Stacks>();
let active: string | null = null;

export const snapshotOf = (p: Pick<Plan, "slots" | "references">): PlanSnapshot => structuredClone({ slots: p.slots, references: p.references });

/** one edit happened: `before` → `after` (clears the future) */
export function recordPlanEdit(planId: string, before: PlanSnapshot, after: PlanSnapshot): void {
  const s = stacks.get(planId) ?? { past: [], future: [], cur: after };
  s.past.push(before);
  if (s.past.length > HISTORY_DEPTH) s.past.shift();
  s.future = [];
  s.cur = after;
  stacks.set(planId, s);
  active = planId;
}

/** the plan Ctrl+Z means (the Storyboard calls this when it shows a plan) */
export function setActivePlan(planId: string | null): void {
  active = planId;
}

/** the plan Ctrl+Z means now */
export function activePlanId(): string | null {
  return active;
}

export function planHistoryDepth(planId: string): { past: number; future: number } {
  const s = stacks.get(planId);
  return { past: s?.past.length ?? 0, future: s?.future.length ?? 0 };
}

export function resetPlanHistory(): void {
  stacks.clear();
  active = null;
}

/** the "plan" undo provider; `view` is the Storyboard tab id READ FROM THE MANIFEST; returns its disposer */
export function armPlanHistory(repo: PlanRepo, view: string, onError: (text: string, detail?: unknown) => void): () => void {
  const write = (planId: string, to: PlanSnapshot): void => {
    // the app's own flags (a slot that waits for a person, a faulty reference) are not edits: an undo keeps them as stored
    repo.updatePlan(planId, (p) => ({ ...p, ...carryAppFlags(p, { slots: structuredClone(to.slots), references: structuredClone(to.references) }) })).catch((e) => onError("Undo could not write the plan.", e));
  };
  const move = (from: "past" | "future"): boolean => {
    const s = active ? stacks.get(active) : undefined;
    if (!s || !active || s[from].length === 0) return false;
    const to = from === "past" ? "future" : "past";
    const target = s[from].pop()!;
    s[to].push(s.cur);
    s.cur = target;
    write(active, target);
    return true;
  };
  const depth = () => (active ? planHistoryDepth(active) : { past: 0, future: 0 });
  return registerHistoryProvider({
    id: "plan",
    views: [view],
    canUndo: () => depth().past > 0,
    canRedo: () => depth().future > 0,
    undo: (ask) => {
      personAsks(ask);
      return move("past");
    },
    redo: (ask) => {
      personAsks(ask);
      return move("future");
    },
  });
}
