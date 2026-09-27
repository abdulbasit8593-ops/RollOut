/**
 * The Navigator's derived view (FP1-4, spec 4.3) — PURE and memoized: from
 * the canvas store's nodes + edges it builds the tree rows the panel draws
 * and the lowercase "haystack" the search runs over. It never rescans on
 * its own: the graph index's `useNavigatorModel()` (src/state/
 * useCanvasIndex.ts) calls `buildNavigator(nodes, edges)` once per
 * STRUCTURE change (never per drag frame or selection click), and a repeat
 * call with the same two arrays gets the SAME model back (a WeakMap on the
 * nodes array + an edges identity check).
 *
 * Shape (ref-05, Appendix A): result cards nest under the generator that
 * made them (the `result` edge, else `data.genId`); everything else is flat,
 * in canvas array order (stable — no sorting this phase). Names come from
 * the one `displayName(node)`; an EMPTY generator is flagged so the panel
 * draws it muted. The status dot (the node status standard) is NOT decided
 * here: a row carries what the dot needs — whether the type shows a status
 * at all (`hasStatus`, from the manifest), the node's `lastRun`, and what the
 * legacy read adapter read from an old status word — and the row's dot
 * subscribes to that ONE node's run (useNodeStatus). A row never carries the
 * raw status word.
 *
 * Budget (spec §4): ≤ 2 ms for 500 nodes — `model.ms` says what it cost;
 * the panel logs a debug line when it is over.
 */
import { displayName } from "../canvas/displayName";
import { getNodeType } from "../kernel/registry/nodeTypes";
import { handleOf } from "../kernel/media/pool";
import { statusUiFor } from "../canvas/status/statusUi";
import { readLegacyStatus, type LegacyRead } from "../canvas/status/useNodeStatus";
import type { StatusMode } from "../canvas/status/presentation";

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
  /** the type can show a status (its manifest's ui.status) — only then does the row's dot subscribe to the node's run */
  hasStatus: boolean;
  /** the manifest's pill mode for the dot (hasStatus rows only) */
  statusMode?: StatusMode;
  /** the manifest's orphan rule (a card born FOR a run) */
  orphan?: "interrupted";
  /** the node shows usable media (the orphan rule only fires without it) */
  hasMedia: boolean;
  /** the node's data.lastRun, as stored (validated where it is read) */
  lastRun?: unknown;
  /** what the legacy read adapter read from an old status word (until the S8 migration) */
  legacy?: LegacyRead;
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
  // parent = the GENERATOR behind a `result` edge, else data.genId when that node exists and IS a generator — only
  // generators parent (one level deep by design); a genId pointing at a card or a note leaves the row top level
  // instead of vanishing under a parent that is never emitted (review R4)
  const kinds = new Map<string, NavKind>();
  for (const n of nodes) kinds.set(n.id, kindOf(n.type ?? "node", n.data));
  const isGen = (id: string) => kinds.get(id) === "generator";
  const parentOf = new Map<string, string>();
  for (const e of edges) if ((e.data as { kind?: string } | undefined)?.kind === "result" && isGen(e.source) && lookup.has(e.target) && !isGen(e.target)) parentOf.set(e.target, e.source);
  for (const n of nodes) {
    const genId = n.data.genId;
    if (!parentOf.has(n.id) && typeof genId === "string" && genId !== n.id && isGen(genId) && !isGen(n.id)) parentOf.set(n.id, genId);
  }
  const rows: NavRow[] = [];
  for (const n of nodes) {
    const type = n.type ?? "node";
    const d = n.data;
    const dn = displayName({ id: n.id, type, data: d }, find);
    const kind = kinds.get(n.id) ?? kindOf(type, d);
    const parentId = parentOf.get(n.id) ?? null;
    const prompt = typeof d.prompt === "string" ? d.prompt : "";
    const file = baseName(d.path) || (typeof d.name === "string" ? d.name : "");
    const text = typeof d.text === "string" ? d.text : "";
    const sui = statusUiFor(type);
    const hasStatus = sui.pill !== "none";
    const legacy = hasStatus ? readLegacyStatus(d) : undefined;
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
      hasStatus,
      ...(sui.pill !== "none" ? { statusMode: sui.pill } : {}),
      ...(sui.orphan ? { orphan: sui.orphan } : {}),
      hasMedia: handleOf(d as { blobKey?: string; path?: string; ephemeral?: boolean }) !== null,
      ...(d.lastRun !== undefined ? { lastRun: d.lastRun } : {}),
      ...(legacy ? { legacy } : {}),
      haystack: `${dn.text} ${prompt} ${type} ${file} ${text}`.toLowerCase(),
    };
    byId.set(n.id, row);
    rows.push(row);
  }
  // only generators parent and a generator is never nested, so the tree is one level deep; a parent listed AFTER
  // its child can happen — children always follow their parent in the output, whatever the array order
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
 * What the tree does when the selection changed ELSEWHERE (the canvas, an
 * agent): the first selected row in tree order is the one to show; when its
 * parent is collapsed the parent must expand first (the row is not in the
 * visible list yet), else the row can be scrolled to at once. Pure — the
 * panel runs it only when the selection changes, never on list changes (a
 * collapse the user just made must stick, review S1).
 */
export function selectionSyncPlan(model: NavModel, selected: ReadonlySet<string>, collapsed: ReadonlySet<string>): { rowId: string | null; expandParent: string | null } {
  if (selected.size === 0) return { rowId: null, expandParent: null };
  const row = model.rows.find((r) => selected.has(r.id));
  if (!row) return { rowId: null, expandParent: null };
  return { rowId: row.id, expandParent: row.parentId && collapsed.has(row.parentId) ? row.parentId : null };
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
