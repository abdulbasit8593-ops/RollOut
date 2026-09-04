/**
 * The Navigator's derived view (FP1-4, spec 4.3) — PURE and memoized: from
 * the canvas store's nodes + edges it builds the tree rows the panel draws
 * and the lowercase "haystack" the search runs over. It never rescans on
 * its own: the panel calls `buildNavigator(nodes, edges)` on every store
 * change and gets the SAME model back while the two arrays are the same
 * objects (a WeakMap on the nodes array + an edges identity check).
 *
 * Shape (ref-05, Appendix A): result cards nest under the generator that
 * made them (the `result` edge, else `data.genId`); everything else is flat,
 * in canvas array order (stable — no sorting this phase). Names come from
 * the one `displayName(node)`; an EMPTY generator is flagged so the panel
 * draws it muted; a result card's `status` feeds the status dot.
 *
 * Budget (spec §4): ≤ 2 ms for 500 nodes — `model.ms` says what it cost;
 * the panel logs a debug line when it is over.
 */
import { displayName } from "../canvas/displayName";
import { getNodeType } from "../kernel/registry/nodeTypes";

export interface NavNode {
  id: string;
  type?: string;
  data: Record<string, unknown>;
  selected?: boolean;
}
export interface NavEdge {
  source: string;
  target: string;
  data?: { kind?: string } | Record<string, unknown>;
}

export type NavKind = "generator" | "result" | "media" | "note" | "other";

export interface NavRow {
  id: string;
  type: string;
  kind: NavKind;
  /** 0 = top level, 1 = nested under `parentId` */
  depth: 0 | 1;
  parentId: string | null;
  children: string[];
  name: string;
  /** the name is derived (prompt words, parent · n, file name…) */
  derived: boolean;
  /** an empty generator — drawn muted */
  empty: boolean;
  /** a result card's run status (queued / running / ready / failed / cancelled), else undefined */
  status?: string;
  /** lowercase: name + prompt + type + file name — the search runs over this, never over React */
  haystack: string;
}

export interface NavModel {
  /** every row, tree order: a parent followed by its children */
  rows: NavRow[];
  byId: Map<string, NavRow>;
  /** how long the build took (ms) — the §4 budget instrument */
  ms: number;
  nodeCount: number;
}

const kindOf = (type: string, data: Record<string, unknown>): NavKind => {
  const cat = getNodeType(type)?.category;
  if (cat === "generators") return "generator";
  if (cat === "results") return "result";
  if (cat === "notes") return "note";
  if (cat === "media" || data.kind === "image" || data.kind === "video") return "media";
  return "other";
};

const baseName = (p: unknown): string => (typeof p === "string" ? p.split(/[\\/]/).pop() ?? "" : "");

function build(nodes: readonly NavNode[], edges: readonly NavEdge[]): NavModel {
  const t0 = performance.now();
  const byId = new Map<string, NavRow>();
  const lookup = new Map(nodes.map((n) => [n.id, n]));
  const find = (id: string) => lookup.get(id);
  // parent = the generator behind a `result` edge, else data.genId when that node exists
  const parentOf = new Map<string, string>();
  for (const e of edges) if ((e.data as { kind?: string } | undefined)?.kind === "result" && lookup.has(e.source) && lookup.has(e.target)) parentOf.set(e.target, e.source);
  for (const n of nodes) {
    const genId = n.data.genId;
    if (!parentOf.has(n.id) && typeof genId === "string" && genId !== n.id && lookup.has(genId)) parentOf.set(n.id, genId);
  }
  const rows: NavRow[] = [];
  for (const n of nodes) {
    const type = n.type ?? "node";
    const d = n.data;
    const dn = displayName({ id: n.id, type, data: d }, find);
    const kind = kindOf(type, d);
    const parentId = parentOf.get(n.id) ?? null;
    const prompt = typeof d.prompt === "string" ? d.prompt : "";
    const file = baseName(d.path) || (typeof d.name === "string" ? d.name : "");
    const text = typeof d.text === "string" ? d.text : "";
    const row: NavRow = {
      id: n.id,
      type,
      kind,
      depth: parentId ? 1 : 0,
      parentId,
      children: [],
      name: dn.text,
      derived: dn.derived,
      empty: kind === "generator" && dn.derived && !prompt.trim(),
      status: kind === "result" && typeof d.status === "string" ? d.status : undefined,
      haystack: `${dn.text} ${prompt} ${type} ${file} ${text}`.toLowerCase(),
    };
    byId.set(n.id, row);
    rows.push(row);
  }
  // a parent that is itself nested cannot happen (only generators parent), but a parent listed AFTER its child can:
  // children always follow their parent in the output, whatever the array order
  for (const r of rows) if (r.parentId) byId.get(r.parentId)?.children.push(r.id);
  const ordered: NavRow[] = [];
  for (const r of rows) {
    if (r.parentId && byId.has(r.parentId)) continue; // emitted with its parent
    ordered.push(r);
    for (const c of r.children) ordered.push(byId.get(c)!);
  }
  return { rows: ordered, byId, ms: performance.now() - t0, nodeCount: nodes.length };
}

const cache = new WeakMap<readonly NavNode[], { edges: readonly NavEdge[]; model: NavModel }>();

/** the model for these arrays — the same object back while both arrays are the same objects */
export function buildNavigator(nodes: readonly NavNode[], edges: readonly NavEdge[]): NavModel {
  const hit = cache.get(nodes);
  if (hit && hit.edges === edges) return hit.model;
  const model = build(nodes, edges);
  cache.set(nodes, { edges, model });
  return model;
}

/** the search's tokens: lowercase, whitespace-split, empty dropped */
export const tokenize = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

export interface NavSearch {
  /** rows whose haystack contains EVERY token */
  matches: Set<string>;
  /** parents of matches — the tree shows them expanded */
  expand: Set<string>;
}

/** all-terms, case-insensitive, over the precomputed haystacks (F10: nothing is escaped or rebuilt per keystroke) */
export function searchNavigator(model: NavModel, query: string): NavSearch {
  const tokens = tokenize(query);
  const matches = new Set<string>();
  const expand = new Set<string>();
  if (tokens.length === 0) return { matches, expand };
  for (const r of model.rows) {
    if (tokens.every((t) => r.haystack.includes(t))) {
      matches.add(r.id);
      if (r.parentId) expand.add(r.parentId);
    }
  }
  return { matches, expand };
}

/**
 * The rows to draw: with a query, every match plus the parents that hold
 * one (kept so the tree reads); without, the top level plus the children of
 * expanded parents.
 */
export function visibleRows(model: NavModel, search: NavSearch | null, expanded: ReadonlySet<string>): NavRow[] {
  const out: NavRow[] = [];
  if (search) {
    for (const r of model.rows) {
      if (search.matches.has(r.id) || search.expand.has(r.id)) out.push(r);
    }
    return out;
  }
  for (const r of model.rows) {
    if (r.depth === 0) out.push(r);
    else if (r.parentId && expanded.has(r.parentId)) out.push(r);
  }
  return out;
}
