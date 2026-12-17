/**
 * Which records apply to a piece of work (pure). A record's scope names a
 * level (global … project) and, usually, a target ("the brand Acme"). The
 * question asked carries what the work is: its brand, category, provider,
 * model, product and project. A global record always applies; any other
 * record applies when the question names its level and the target matches
 * (case-insensitive; a record with no target matches any value of its level).
 * A question that does not name a level never matches a record of that level
 * — an unknown is not a yes.
 */
import type { KnowledgeRecord } from "../../kernel/protocol/harness";

export interface ScopeQuery {
  project?: string;
  brand?: string;
  category?: string;
  provider?: string;
  model?: string;
  product?: string;
}

const norm = (s: string): string => s.trim().toLowerCase();

export function inScope(record: Pick<KnowledgeRecord, "scope">, q: ScopeQuery): boolean {
  const { level, target } = record.scope;
  if (level === "global") return true;
  const asked = q[level];
  if (asked === undefined || asked.trim() === "") return false;
  return target === undefined || target.trim() === "" || norm(target) === norm(asked);
}
