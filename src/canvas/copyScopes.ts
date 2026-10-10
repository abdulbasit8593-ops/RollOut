/**
 * Copy scopes (FP1-4, spec 4.4, ledger F11) — PURE set arithmetic over the
 * canvas graph. What "copy" takes along:
 *
 *   nodes            — exactly the selection (the default, today's Ctrl+C)
 *   upstream         — the selection ∪ every ANCESTOR: a reverse BFS from the
 *                      seeds over `ref` edges (references and frame slots —
 *                      a frame IS a ref edge with a slot), `link` edges, and
 *                      `result` edges walked backwards (a result card's
 *                      producer is its generator — the card cannot be re-made
 *                      without it). "Copy with workflow" in the UI.
 *   upstream+results — `upstream`, plus every result card reachable FORWARD
 *                      through `result` edges from anything in the set.
 *
 * `note` edges (an older save's) are never followed (a note pinned to a card was
 * commentary, not lineage). Paste is untouched: ids are regenerated and
 * MediaHandles are shared — bytes are never copied.
 */
export type CopyScope = "nodes" | "upstream" | "upstream+results";
export const COPY_SCOPES: readonly CopyScope[] = ["nodes", "upstream", "upstream+results"];

export interface ScopeEdge {
  source: string;
  target: string;
  data?: { kind?: string } | Record<string, unknown>;
}

const kindOf = (e: ScopeEdge): string | undefined => (e.data as { kind?: string } | undefined)?.kind;
const ANCESTRY = new Set(["ref", "link", "result"]);

/** the node ids a copy of `scope` takes along, seeds included */
export function scopeIds(edges: readonly ScopeEdge[], seedIds: readonly string[], scope: CopyScope): Set<string> {
  const out = new Set(seedIds);
  if (scope === "nodes") return out;
  // ancestors: reverse BFS over ref / link / result edges (never note)
  const incoming = new Map<string, string[]>();
  for (const e of edges) {
    const k = kindOf(e);
    if (!k || !ANCESTRY.has(k)) continue;
    const list = incoming.get(e.target);
    if (list) list.push(e.source);
    else incoming.set(e.target, [e.source]);
  }
  const queue = [...out];
  while (queue.length) {
    const id = queue.pop()!;
    for (const src of incoming.get(id) ?? []) {
      if (!out.has(src)) {
        out.add(src);
        queue.push(src);
      }
    }
  }
  if (scope === "upstream") return out;
  // + results: forward over result edges from anything in the set, until nothing new
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of edges) {
      if (kindOf(e) === "result" && out.has(e.source) && !out.has(e.target)) {
        out.add(e.target);
        grew = true;
      }
    }
  }
  return out;
}
