// FR-KNW-07: the briefing tool's seam. The agent tool `briefing` answers from
// whatever source a plugin registered (state of the plan, the rules in scope, the
// budget, what is waiting). The kernel owns only the seam: no source registered =
// the tool answers NOT_AVAILABLE. One source PER ROLE (FR-CHK-09): `{ role }`
// registers the briefing a session of that role gets (the verify plugin's checker
// briefing); no role = the default, which every other session gets. The newest
// registration for a role wins and its disposer only clears itself.
import type { AgentRole } from "../protocol/agentRoles";

export type BriefingSource = (p: { planId?: string; stage?: string; role?: AgentRole }) => Promise<unknown>;

const sources = new Map<AgentRole | null, BriefingSource>();

/** Register the briefing source for a role (none = the default); returns a disposer (a later source is never cleared by an older disposer). */
export function registerBriefingSource(fn: BriefingSource, opts: { role?: AgentRole | null } = {}): () => void {
  const role = opts.role ?? null;
  sources.set(role, fn);
  return () => {
    if (sources.get(role) === fn) sources.delete(role);
  };
}

/** The source for a session of this role: the role's own, else the default; null when none is registered. */
export function getBriefingSource(role: AgentRole | null = null): BriefingSource | null {
  return (role !== null ? sources.get(role) : undefined) ?? sources.get(null) ?? null;
}
