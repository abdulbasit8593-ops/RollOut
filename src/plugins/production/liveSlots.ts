/**
 * Which slots of which plan have work running RIGHT NOW — the ONE source the
 * Storyboard reads for its "In progress" state (FR-PLN-05; C7 `in-progress`).
 * A tiny in-memory store: live work is a session fact, never stored.
 *
 * `plan.generate` (generate.ts) marks its slots when it starts its run and
 * clears each one when that slot's request ends — its takes arrived, it failed
 * or it was cancelled. A plugin never writes this from outside the production
 * plugin.
 */
import { create } from "zustand";

const EMPTY: ReadonlySet<string> = new Set();

interface LiveState {
  byPlan: Readonly<Record<string, ReadonlySet<string>>>;
}

const useLive = create<LiveState>(() => ({ byPlan: {} }));

/** these slots of the plan have work running (a set is replaced only when it really changes) */
export function markLive(planId: string, slotIds: string[]): void {
  const cur = useLive.getState().byPlan[planId] ?? EMPTY;
  if (slotIds.every((id) => cur.has(id))) return;
  useLive.setState((s) => ({ byPlan: { ...s.byPlan, [planId]: new Set([...cur, ...slotIds]) } }));
}

/** these slots of the plan have no work running any more */
export function clearLive(planId: string, slotIds: string[]): void {
  const cur = useLive.getState().byPlan[planId];
  if (!cur || !slotIds.some((id) => cur.has(id))) return;
  const next = new Set([...cur].filter((id) => !slotIds.includes(id)));
  useLive.setState((s) => {
    const byPlan = { ...s.byPlan };
    if (next.size === 0) delete byPlan[planId];
    else byPlan[planId] = next;
    return { byPlan };
  });
}

export function liveSlotsOf(planId: string): ReadonlySet<string> {
  return useLive.getState().byPlan[planId] ?? EMPTY;
}

/** the plan's live slots; the same object until THAT plan's set changes */
export function useLiveSlots(planId: string | null): ReadonlySet<string> {
  return useLive((s) => (planId ? (s.byPlan[planId] ?? EMPTY) : EMPTY));
}

/** tests */
export function resetLiveSlots(): void {
  useLive.setState({ byPlan: {} });
}
