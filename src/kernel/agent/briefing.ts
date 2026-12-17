// FR-KNW-07: the briefing tool's seam. The agent tool `briefing` answers from
// whatever source the production plugin registered (state of the plan, the
// rules in scope, the budget, what is waiting). The kernel owns only the seam:
// no source registered = the tool answers NOT_AVAILABLE. One source at a time;
// the newest registration wins and its disposer only clears itself.

export type BriefingSource = (p: { planId?: string; stage?: string }) => Promise<unknown>;

let current: BriefingSource | null = null;

/** Register the briefing source; returns a disposer (a later source is never cleared by an older disposer). */
export function registerBriefingSource(fn: BriefingSource): () => void {
  current = fn;
  return () => {
    if (current === fn) current = null;
  };
}

export function getBriefingSource(): BriefingSource | null {
  return current;
}
