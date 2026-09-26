/**
 * The canvas GRAPH INDEX (rebuild step C2a; data plane R2 + node standard S2):
 * every fact a card or an edge derives from the whole graph — its notes, its
 * pile, its references, which of its ports are connected, its source card,
 * plugin facts — computed ONCE per change in O(N + E) and read BY ID.
 *
 * Before the index, each card ran its own whole-graph selector on every store
 * write (a note badge scanned every edge, a pile badge every node, an edge
 * every node), so one drag frame cost O(N^2). Now there is ONE canvasStore
 * subscription (bindCanvasIndex, armed by canvasStore.ts right after the live
 * store is made). It classifies each change by comparing node / edge objects:
 *
 * - `geometry`  — only position / measured / dragging / resizing / size keys
 *   moved (a drag frame, a re-measure). No rebuild, no global notify: the
 *   moved ids' entries are swapped in `nodeById` and only those ids' listeners
 *   hear it (O(N) identity checks, nothing more).
 * - `selection` — a node's or edge's `selected` flag flipped. `selectedIds`,
 *   the moved nodes' `facts.selected`, their edges' `neighborSelected` and the
 *   selection keys are recomputed; nothing else is.
 * - `structure` — anything else (a data / type / zIndex change, an add, a
 *   removal, a reorder, an edge's content, another canvas). A full rebuild
 *   (buildCanvasIndex) that REUSES the previous facts / content / keys objects
 *   when they are equal, so React sees a new snapshot only where one changed,
 *   and only those ids are notified.
 *
 * Readers use the hooks in useCanvasIndex.ts (useNodeFacts, useEdgeFacts,
 * useNodeContent, useNodeData, useCanvasKey, useStructureDerived,
 * useNavigatorModel) or, in a handler, `canvasIndex.current()` (never a
 * `getState().nodes.find`). Plugins add their own per-node facts with
 * `registerNodeFacts` (they land in `facts.ext[providerId]`).
 *
 * Geometry has one signal of its own: `measuredCount` (how many cards React
 * Flow has measured), heard through `subscribeMeasured` — FlowCanvas re-maps
 * the edges when it moves; the global `subscribe` never fires for it.
 *
 * The index is also the ONE place `studio.poolChanged` is announced (when the
 * ready-media id set changes; it used to be an O(N) poolIds scan on every drag
 * frame) and where the `indexBuilds` counter and the `canvasIndex.build` span
 * are fed.
 *
 * This module never imports canvasStore (canvasStore imports it and binds the
 * live instance at its own evaluation — the other direction would be a cycle).
 */
import type { Edge, Node } from "@xyflow/react";
import type { MediaHandle } from "../kernel/protocol/media";
import { handleOf, poolIds } from "../kernel/media/pool";
import { eventHub } from "../kernel/events/hub";
import { perf } from "../debug/perf";

/** The separator of the joined id keys (idsKey, selectedKey): the record-separator glyph, never in an id. */
export const KEY_SEP = "␞";

/* ------------------------------------------------------------------ the facts */

/** A collapsed pile this card sits in: how many cards, and whether this one wears the badge (zIndex equals the pile's max; ties are all on top). */
export interface StackInfo {
  readonly count: number;
  readonly isTop: boolean;
}

/** What arrives on a generator's reference inputs. */
export interface RefFacts {
  /** `data.name` of the sources of incoming kind:"ref" edges, in NODE-ARRAY order (each source once); null = no name (the caller's fallback: "image" / "media") */
  readonly names: readonly (string | null)[];
  /** incoming kind:"ref" edges with no data.slot (a dangling one counts) */
  readonly ingredientCount: number;
  /** an incoming edge carries data.slot "first" (whatever its kind) */
  readonly firstFilled: boolean;
  /** an incoming edge carries data.slot "last" (whatever its kind) */
  readonly lastFilled: boolean;
}

/** One port this card's STORED edges name (the I20 placeholder draws exactly these). An absent handle names the default: "in" / "out". */
export interface HandleUse {
  readonly id: string;
  readonly direction: "in" | "out";
}

/** The card `data.sourceNodeId` names, resolved (the Audio card's video, the transcript's clip). */
export interface SourceFacts {
  readonly id: string;
  /** its `data.name` when that is a string */
  readonly name: string | null;
  /** where its bytes are (handleOf its data) — null when it names none */
  readonly handle: MediaHandle | null;
  /** its media length: `mediaDurationSec`, else `durationSec` */
  readonly durationSec?: number;
}

export interface NodeFacts {
  readonly id: string;
  readonly selected: boolean;
  /** the trimmed, non-empty `text` of the text cards whose note edges arrive here, in EDGE order */
  readonly notes: readonly string[];
  /** the pile this card sits in, or null */
  readonly stack: StackInfo | null;
  readonly refs: RefFacts;
  /** an edge arrives on the default input (target handle "in" or none) */
  readonly inputConnected: boolean;
  /** every input port id with at least one incoming edge (an absent target handle counts as "in") */
  readonly inPorts: ReadonlySet<string>;
  /** every (port, direction) the stored edges touching this card name — sorted: "in" first, then by id */
  readonly handlesUsed: readonly HandleUse[];
  /** the card `data.sourceNodeId` names, when it exists */
  readonly source: SourceFacts | null;
  /** plugin facts, keyed by provider id (registerNodeFacts) */
  readonly ext: Readonly<Record<string, unknown>>;
}

export interface EdgeFacts {
  /** either end of the edge is a selected card (the edge highlights) */
  readonly neighborSelected: boolean;
}

/** {id, type, data} — a new object ONLY when the node's type or data object changed (never on a drag, a select or a re-measure). */
export interface NodeContent {
  readonly id: string;
  readonly type: string | undefined;
  readonly data: Record<string, unknown>;
}

export interface CanvasKeys {
  readonly nodeCount: number;
  readonly empty: boolean;
  /** every node id, array order, joined with KEY_SEP */
  readonly idsKey: string;
  /** the selected node ids, array order, joined with KEY_SEP */
  readonly selectedKey: string;
  readonly selectedCount: number;
  /** kernel/media/pool.ts poolIds: the ready media, sorted */
  readonly poolIds: readonly string[];
  /** poolIds joined with "," — what studio.poolChanged compares */
  readonly poolKey: string;
  /** the tags / categories signature of every card (the Inspector's tag pool re-reads on it) */
  readonly facetKey: string;
}

export interface CanvasIndex {
  readonly canvasId: string | null;
  /** the store's arrays themselves (never copies) */
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
  readonly nodeById: ReadonlyMap<string, Node>;
  readonly edgeById: ReadonlyMap<string, Edge>;
  readonly contentById: ReadonlyMap<string, NodeContent>;
  readonly factsById: ReadonlyMap<string, NodeFacts>;
  readonly edgeFactsById: ReadonlyMap<string, EdgeFacts>;
  /** node id → the ids of the edges touching it (either end), edge order */
  readonly edgesByNode: ReadonlyMap<string, readonly string[]>;
  /** the selected node ids, array order */
  readonly selectedIds: readonly string[];
  /** data.batchId → how many cards carry it */
  readonly batchCountById: ReadonlyMap<string, number>;
  readonly keys: CanvasKeys;
  /** bumps when any node's type / data / zIndex changed, a node was added / removed / reordered, an edge's content changed, or another canvas opened */
  readonly structureVersion: number;
  /** bumps when a node's or an edge's `selected` flag changed */
  readonly selectionVersion: number;
  /** how many nodes React Flow has measured (`node.measured` set) — a GEOMETRY count, heard through `subscribeMeasured`, never through `subscribe` */
  readonly measuredCount: number;
}

export type ChangeClass = "none" | "geometry" | "selection" | "structure";

const EMPTY_STRINGS: readonly string[] = Object.freeze([]);
const EMPTY_NAMES: readonly (string | null)[] = Object.freeze([]);
const EMPTY_SET: ReadonlySet<string> = new Set<string>();
const EMPTY_HANDLES: readonly HandleUse[] = Object.freeze([]);
const EMPTY_EXT: Readonly<Record<string, unknown>> = Object.freeze({});
const EMPTY_REFS: RefFacts = Object.freeze({ names: EMPTY_NAMES, ingredientCount: 0, firstFilled: false, lastFilled: false });

/** The facts of an id the index does not know (a module constant: a stable snapshot). */
export const EMPTY_FACTS: NodeFacts = Object.freeze({
  id: "",
  selected: false,
  notes: EMPTY_STRINGS,
  stack: null,
  refs: EMPTY_REFS,
  inputConnected: false,
  inPorts: EMPTY_SET,
  handlesUsed: EMPTY_HANDLES,
  source: null,
  ext: EMPTY_EXT,
});

const EDGE_LIT: EdgeFacts = Object.freeze({ neighborSelected: true });
const EDGE_DIM: EdgeFacts = Object.freeze({ neighborSelected: false });
/** The facts of an edge id the index does not know. */
export const EMPTY_EDGE_FACTS: EdgeFacts = EDGE_DIM;

const EMPTY_KEYS: CanvasKeys = Object.freeze({ nodeCount: 0, empty: true, idsKey: "", selectedKey: "", selectedCount: 0, poolIds: EMPTY_STRINGS, poolKey: "", facetKey: "" });

/* ------------------------------------------------------------------ plugin fact providers */

/** What a provider's `get` receives. */
export interface FactsNode {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

/** A plugin's per-node facts (the sequence card's summary…): `get` runs for every node of `types` on a structure change, and again for the ids `subscribe`'s callback names (all of them when it names none). */
export interface NodeFactsProvider {
  /** the key in `facts.ext` — namespaced, like `seq.summary` */
  id: string;
  types: readonly string[];
  subscribe(cb: (ids?: readonly string[]) => void): () => void;
  get(node: FactsNode): unknown;
}

const providers: NodeFactsProvider[] = [];

/* ------------------------------------------------------------------ equality helpers */

/** structural equality of JSON-like values (plugin facts, media handles) */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

const sameStack = (a: StackInfo | null, b: StackInfo | null): boolean => a === b || (!!a && !!b && a.count === b.count && a.isTop === b.isTop);
const sameRefs = (a: RefFacts, b: RefFacts): boolean =>
  a === b || (sameArray(a.names, b.names) && a.ingredientCount === b.ingredientCount && a.firstFilled === b.firstFilled && a.lastFilled === b.lastFilled);
const sameHandles = (a: readonly HandleUse[], b: readonly HandleUse[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].direction !== b[i].direction) return false;
  return true;
};
const sameSource = (a: SourceFacts | null, b: SourceFacts | null): boolean =>
  a === b || (!!a && !!b && a.id === b.id && a.name === b.name && a.durationSec === b.durationSec && sameValue(a.handle, b.handle));
function sameExt(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  if (a === b) return true;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !sameValue(a[k], b[k])) return false;
  return true;
}

/** `next` with every part that equals `prev`'s swapped for prev's own object; `prev` itself when nothing differs. */
function reuseFacts(prev: NodeFacts | undefined, next: NodeFacts): NodeFacts {
  if (!prev) return next;
  const notes = sameArray(prev.notes, next.notes) ? prev.notes : next.notes;
  const stack = sameStack(prev.stack, next.stack) ? prev.stack : next.stack;
  const refs = sameRefs(prev.refs, next.refs) ? prev.refs : next.refs;
  const inPorts = sameSet(prev.inPorts, next.inPorts) ? prev.inPorts : next.inPorts;
  const handlesUsed = sameHandles(prev.handlesUsed, next.handlesUsed) ? prev.handlesUsed : next.handlesUsed;
  const source = sameSource(prev.source, next.source) ? prev.source : next.source;
  const ext = sameExt(prev.ext, next.ext) ? prev.ext : next.ext;
  if (
    prev.id === next.id &&
    prev.selected === next.selected &&
    prev.inputConnected === next.inputConnected &&
    notes === prev.notes &&
    stack === prev.stack &&
    refs === prev.refs &&
    inPorts === prev.inPorts &&
    handlesUsed === prev.handlesUsed &&
    source === prev.source &&
    ext === prev.ext
  )
    return prev;
  return { ...next, notes, stack, refs, inPorts, handlesUsed, source, ext };
}

function reuseKeys(prev: CanvasKeys | undefined, next: CanvasKeys): CanvasKeys {
  if (!prev) return next;
  const poolIdsArr = prev.poolKey === next.poolKey ? prev.poolIds : next.poolIds;
  if (
    prev.nodeCount === next.nodeCount &&
    prev.idsKey === next.idsKey &&
    prev.selectedKey === next.selectedKey &&
    prev.poolKey === next.poolKey &&
    prev.facetKey === next.facetKey
  )
    return prev;
  return { ...next, poolIds: poolIdsArr };
}

/* ------------------------------------------------------------------ classification */

/** keys whose change is GEOMETRY only (React Flow's drag / measure / resize writes and the declared box) */
const NODE_GEOMETRY_KEYS: ReadonlySet<string> = new Set(["position", "positionAbsolute", "measured", "dragging", "resizing", "width", "height", "handles", "internals"]);

type NodeDelta = "none" | "geometry" | "selection" | "structure";

function nodeDelta(a: Node, b: Node): NodeDelta {
  if (a === b) return "none";
  let out: NodeDelta = "geometry"; // a new object: at least its entry moves
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  for (const k in rb) {
    if (Object.is(ra[k], rb[k])) continue;
    if (k === "selected") {
      if (!!ra[k] !== !!rb[k]) out = "selection";
      continue;
    }
    if (!NODE_GEOMETRY_KEYS.has(k)) return "structure";
  }
  for (const k in ra) {
    if (k in rb) continue;
    if (k === "selected") {
      if (ra[k]) out = "selection";
      continue;
    }
    if (!NODE_GEOMETRY_KEYS.has(k)) return "structure";
  }
  return out;
}

function edgeDelta(a: Edge, b: Edge): "none" | "selection" | "structure" {
  if (a === b) return "none";
  let out: "none" | "selection" = "none";
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  for (const k in rb) {
    if (Object.is(ra[k], rb[k])) continue;
    if (k === "selected") {
      if (!!ra[k] !== !!rb[k]) out = "selection";
      continue;
    }
    return "structure";
  }
  for (const k in ra) {
    if (k in rb) continue;
    if (k === "selected") {
      if (ra[k]) out = "selection";
      continue;
    }
    return "structure";
  }
  return out;
}

const RANK: Readonly<Record<ChangeClass, number>> = { none: 0, geometry: 1, selection: 2, structure: 3 };

interface Diff {
  cls: ChangeClass;
  /** indices of nodes whose object changed (geometry / selection) */
  movedNodes: number[];
  /** ids of nodes whose `selected` flag flipped */
  selectionFlips: string[];
  /** an edge's `selected` flag flipped */
  edgeSelection: boolean;
  /** indices of edges whose object changed (with equal content) */
  movedEdges: number[];
}

function diff(prev: CanvasIndex, nodes: readonly Node[], edges: readonly Edge[]): Diff {
  const d: Diff = { cls: "none", movedNodes: [], selectionFlips: [], edgeSelection: false, movedEdges: [] };
  if (nodes.length !== prev.nodes.length || edges.length !== prev.edges.length) return { ...d, cls: "structure" };
  let rank = 0;
  if (nodes !== prev.nodes) {
    for (let i = 0; i < nodes.length; i++) {
      const a = prev.nodes[i];
      const b = nodes[i];
      if (a === b) continue;
      if (a.id !== b.id) return { ...d, cls: "structure" };
      const k = nodeDelta(a, b);
      if (k === "structure") return { ...d, cls: "structure" };
      d.movedNodes.push(i);
      if (k === "selection") d.selectionFlips.push(b.id);
      rank = Math.max(rank, RANK[k]);
    }
  }
  if (edges !== prev.edges) {
    for (let i = 0; i < edges.length; i++) {
      const a = prev.edges[i];
      const b = edges[i];
      if (a === b) continue;
      if (a.id !== b.id) return { ...d, cls: "structure" };
      const k = edgeDelta(a, b);
      if (k === "structure") return { ...d, cls: "structure" };
      d.movedEdges.push(i);
      if (k === "selection") {
        d.edgeSelection = true;
        rank = Math.max(rank, RANK.selection);
      }
    }
  }
  d.cls = rank === RANK.selection ? "selection" : rank === RANK.geometry ? "geometry" : "none";
  return d;
}

/**
 * How `nodes` / `edges` differ from what `prev` indexed, in one O(N + E) identity scan: a node whose only
 * changed keys are position / measured / dragging / resizing / size is "geometry"; a flipped `selected` flag
 * is "selection"; anything else (data, type, zIndex, an add / remove / reorder, an edge's content) is "structure".
 */
export function classifyChange(prev: CanvasIndex, nodes: readonly Node[], edges: readonly Edge[]): ChangeClass {
  return diff(prev, nodes, edges).cls;
}

/* ------------------------------------------------------------------ the pure build */

type Data = Record<string, unknown>;
const dataOf = (x: { data?: unknown } | undefined): Data => ((x?.data ?? {}) as Data);
const kindOf = (e: Edge): unknown => (e.data as { kind?: unknown } | undefined)?.kind;
const slotOf = (e: Edge): unknown => (e.data as { slot?: unknown } | undefined)?.slot;

function extOf(n: Node): Readonly<Record<string, unknown>> {
  if (providers.length === 0) return EMPTY_EXT;
  let out: Record<string, unknown> | null = null;
  for (const p of providers) {
    if (!n.type || !p.types.includes(n.type)) continue;
    let v: unknown;
    try {
      v = p.get({ id: n.id, type: n.type, data: dataOf(n) });
    } catch {
      v = undefined; // a throwing provider must not take the canvas down
    }
    (out ??= {})[p.id] = v;
  }
  return out ?? EMPTY_EXT;
}

function sourceOf(n: Node, nodeById: ReadonlyMap<string, Node>): SourceFacts | null {
  const sid = dataOf(n).sourceNodeId;
  if (typeof sid !== "string") return null;
  const src = nodeById.get(sid);
  if (!src) return null;
  const sd = dataOf(src);
  const dur = typeof sd.mediaDurationSec === "number" ? sd.mediaDurationSec : typeof sd.durationSec === "number" ? sd.durationSec : undefined;
  const out: { id: string; name: string | null; handle: MediaHandle | null; durationSec?: number } = {
    id: src.id,
    name: typeof sd.name === "string" ? sd.name : null,
    handle: handleOf(sd as { blobKey?: string; path?: string; ephemeral?: boolean }),
  };
  if (dur !== undefined) out.durationSec = dur;
  return out;
}

function facetKeyOf(nodes: readonly Node[]): string {
  let k = "";
  for (const n of nodes) {
    const d = dataOf(n) as { tags?: unknown; categories?: unknown };
    if (Array.isArray(d.tags) && d.tags.length) k += `#${d.tags.join("#")}`;
    if (Array.isArray(d.categories) && d.categories.length) k += `@${d.categories.join("@")}`;
  }
  return k;
}

const HANDLE_ORDER = (a: HandleUse, b: HandleUse): number => (a.direction === b.direction ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.direction === "in" ? -1 : 1);

/**
 * The whole index of one graph, pure, O(N + E). With `prev`, every facts / content / keys object that equals
 * prev's is prev's own object (stable snapshots for React), and the versions continue from prev's.
 */
export function buildCanvasIndex(canvasId: string | null, nodes: readonly Node[], edges: readonly Edge[], prev?: CanvasIndex): CanvasIndex {
  const nodeById = new Map<string, Node>();
  const nodeOrder = new Map<string, number>();
  nodes.forEach((n, i) => {
    if (nodeById.has(n.id)) return; // a duplicate id: the first one answers (the legacy `find`)
    nodeById.set(n.id, n);
    nodeOrder.set(n.id, i);
  });

  const edgeById = new Map<string, Edge>();
  const edgesByNode = new Map<string, string[]>();
  const inEdges = new Map<string, Edge[]>();
  const outEdges = new Map<string, Edge[]>();
  const firstRefTarget = new Map<string, string>(); // source → the target of its FIRST kind:"ref" edge
  const refSources = new Map<string, Set<string>>(); // target → the sources of its kind:"ref" edges
  const push = <V>(m: Map<string, V[]>, k: string, v: V) => {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  };
  for (const e of edges) {
    if (!edgeById.has(e.id)) edgeById.set(e.id, e);
    push(edgesByNode, e.source, e.id);
    if (e.target !== e.source) push(edgesByNode, e.target, e.id);
    push(inEdges, e.target, e);
    push(outEdges, e.source, e);
    if (kindOf(e) === "ref") {
      if (!firstRefTarget.has(e.source)) firstRefTarget.set(e.source, e.target);
      const s = refSources.get(e.target);
      if (s) s.add(e.source);
      else refSources.set(e.target, new Set([e.source]));
    }
  }

  // piles: generated images by batch, references by the generator they feed — one summary per pile
  const stacked = (n: Node | undefined): n is Node => !!n && !!dataOf(n).stacked;
  const batchPiles = new Map<unknown, { count: number; topZ: number }>();
  const batchCountById = new Map<string, number>();
  const selectedIds: string[] = [];
  for (const n of nodes) {
    const d = dataOf(n);
    if (typeof d.batchId === "string") batchCountById.set(d.batchId, (batchCountById.get(d.batchId) ?? 0) + 1);
    if (n.selected) selectedIds.push(n.id);
    if (n.type === "genImage" && d.stacked) {
      const p = batchPiles.get(d.batchId);
      const z = n.zIndex ?? 0;
      if (p) {
        p.count++;
        p.topZ = Math.max(p.topZ, z);
      } else batchPiles.set(d.batchId, { count: 1, topZ: z });
    }
  }
  const refPiles = new Map<string, { count: number; topZ: number }>();
  const refPile = (target: string) => {
    let p = refPiles.get(target);
    if (p) return p;
    p = { count: 0, topZ: -Infinity };
    for (const sid of refSources.get(target) ?? []) {
      const s = nodeById.get(sid);
      if (!stacked(s)) continue;
      p.count++;
      p.topZ = Math.max(p.topZ, s.zIndex ?? 0);
    }
    refPiles.set(target, p);
    return p;
  };
  const stackOf = (n: Node): StackInfo | null => {
    const d = dataOf(n);
    if (!d.stacked) return null;
    let pile: { count: number; topZ: number } | undefined;
    if (n.type === "genImage") {
      if (typeof d.batchId === "number" && Number.isNaN(d.batchId)) return null; // NaN never equals itself: no pile
      pile = batchPiles.get(d.batchId);
    } else {
      const target = firstRefTarget.get(n.id);
      if (target === undefined) return null;
      pile = refPile(target);
    }
    if (!pile || pile.count < 2) return null;
    return { count: pile.count, isTop: (n.zIndex ?? 0) === pile.topZ };
  };

  const contentById = new Map<string, NodeContent>();
  const factsById = new Map<string, NodeFacts>();
  for (const n of nodeById.values()) {
    const pc = prev?.contentById.get(n.id);
    contentById.set(n.id, pc && pc.type === n.type && pc.data === n.data ? pc : { id: n.id, type: n.type, data: dataOf(n) });

    const ins = inEdges.get(n.id) ?? [];
    const outs = outEdges.get(n.id) ?? [];
    const notes: string[] = [];
    let ingredientCount = 0;
    let firstFilled = false;
    let lastFilled = false;
    let inputConnected = false;
    const inPorts = new Set<string>();
    const handleKeys = new Set<string>();
    const handles: HandleUse[] = [];
    for (const e of ins) {
      const kind = kindOf(e);
      if (kind === "note") {
        const src = nodeById.get(e.source);
        if (src && src.type === "text") {
          const t = String((dataOf(src) as { text?: unknown }).text ?? "").trim();
          if (t) notes.push(t);
        }
      }
      const slot = slotOf(e);
      if (kind === "ref" && !slot) ingredientCount++;
      if (slot === "first") firstFilled = true;
      if (slot === "last") lastFilled = true;
      if (e.targetHandle === "in" || e.targetHandle == null) inputConnected = true;
      const port = e.targetHandle ?? "in";
      inPorts.add(port);
      if (!handleKeys.has(`in:${port}`)) {
        handleKeys.add(`in:${port}`);
        handles.push({ id: port, direction: "in" });
      }
    }
    for (const e of outs) {
      const port = e.sourceHandle ?? "out";
      if (!handleKeys.has(`out:${port}`)) {
        handleKeys.add(`out:${port}`);
        handles.push({ id: port, direction: "out" });
      }
    }
    handles.sort(HANDLE_ORDER);

    const srcIds = refSources.get(n.id);
    let names: readonly (string | null)[] = EMPTY_NAMES;
    if (srcIds && srcIds.size) {
      const present = [...srcIds].filter((sid) => nodeById.has(sid)).sort((a, b) => nodeOrder.get(a)! - nodeOrder.get(b)!);
      names = present.map((sid) => {
        const nm = dataOf(nodeById.get(sid)).name;
        return nm == null ? null : String(nm);
      });
    }
    const refs: RefFacts =
      names.length === 0 && ingredientCount === 0 && !firstFilled && !lastFilled ? EMPTY_REFS : { names, ingredientCount, firstFilled, lastFilled };

    const facts: NodeFacts = {
      id: n.id,
      selected: !!n.selected,
      notes: notes.length ? notes : EMPTY_STRINGS,
      stack: stackOf(n),
      refs,
      inputConnected,
      inPorts: inPorts.size ? inPorts : EMPTY_SET,
      handlesUsed: handles.length ? handles : EMPTY_HANDLES,
      source: sourceOf(n, nodeById),
      ext: extOf(n),
    };
    factsById.set(n.id, reuseFacts(prev?.factsById.get(n.id), facts));
  }

  const edgeFactsById = new Map<string, EdgeFacts>();
  for (const e of edges) {
    const lit = !!nodeById.get(e.source)?.selected || !!nodeById.get(e.target)?.selected;
    edgeFactsById.set(e.id, lit ? EDGE_LIT : EDGE_DIM);
  }

  let measuredCount = 0;
  for (const n of nodes) if (n.measured) measuredCount++;

  const pool = poolIds(nodes as Node[]);
  const selectedKey = selectedIds.join(KEY_SEP);
  const keys = reuseKeys(prev?.keys, {
    nodeCount: nodes.length,
    empty: nodes.length === 0,
    idsKey: nodes.map((n) => n.id).join(KEY_SEP),
    selectedKey,
    selectedCount: selectedIds.length,
    poolIds: pool,
    poolKey: pool.join(","),
    facetKey: facetKeyOf(nodes),
  });

  return {
    canvasId,
    nodes,
    edges,
    nodeById,
    edgeById,
    contentById,
    factsById,
    edgeFactsById,
    edgesByNode,
    selectedIds,
    batchCountById,
    keys,
    structureVersion: (prev?.structureVersion ?? 0) + 1,
    selectionVersion: (prev?.selectionVersion ?? 0) + (prev && prev.keys.selectedKey !== selectedKey ? 1 : 0),
    measuredCount,
  };
}

/** The index of nothing (no canvas open, or before the store is bound). */
export const EMPTY_INDEX: CanvasIndex = Object.freeze({
  canvasId: null,
  nodes: Object.freeze([]) as readonly Node[],
  edges: Object.freeze([]) as readonly Edge[],
  nodeById: new Map(),
  edgeById: new Map(),
  contentById: new Map(),
  factsById: new Map(),
  edgeFactsById: new Map(),
  edgesByNode: new Map(),
  selectedIds: EMPTY_STRINGS,
  batchCountById: new Map(),
  keys: EMPTY_KEYS,
  structureVersion: 0,
  selectionVersion: 0,
  measuredCount: 0,
});

/* ------------------------------------------------------------------ the live service */

/** The slice of a canvas store the index reads (canvasStore, or a test's createCanvasStore()). */
export interface IndexedState {
  id: string | null;
  nodes: Node[];
  edges: Edge[];
}
export interface IndexSource {
  getState(): IndexedState;
  subscribe(fn: (s: IndexedState, prev: IndexedState) => void): () => void;
}

export interface CanvasIndexService {
  /** the index of the bound store's CURRENT state (synchronously current after any set) */
  current(): CanvasIndex;
  /** fires when a structure or selection change moved the keys / facts (never on a geometry-only change) */
  subscribe(cb: () => void): () => void;
  /** fires when this node id's node object, content or facts changed */
  subscribeId(id: string, cb: () => void): () => void;
  /** fires when this edge id's facts changed */
  subscribeEdge(id: string, cb: () => void): () => void;
  /** fires when `measuredCount` changed (React Flow measured a card that was not measured) — a geometry signal the global `subscribe` never carries */
  subscribeMeasured(cb: () => void): () => void;
  /** bind a store (one at a time); `announcePool` makes this the studio.poolChanged announcer. Returns the unbind. */
  bind(store: IndexSource, opts?: { announcePool?: boolean }): () => void;
}

const liveServices = new Set<{ refreshExt(ids?: readonly string[]): void }>();

export function createCanvasIndexService(): CanvasIndexService {
  let idx: CanvasIndex = EMPTY_INDEX;
  let source: IndexSource | null = null;
  const globalListeners = new Set<() => void>();
  const idListeners = new Map<string, Set<() => void>>();
  const edgeListeners = new Map<string, Set<() => void>>();
  const measuredListeners = new Set<() => void>();
  let pendingMeasured = false;
  // what the next flush notifies (a lazy sync inside current() queues; the store subscription flushes)
  const pendingIds = new Set<string>();
  const pendingEdges = new Set<string>();
  let pendingGlobal = false;

  const addTo = (m: Map<string, Set<() => void>>, id: string, cb: () => void) => {
    let s = m.get(id);
    if (!s) m.set(id, (s = new Set()));
    s.add(cb);
    return () => {
      s!.delete(cb);
      if (s!.size === 0 && m.get(id) === s) m.delete(id);
    };
  };

  function flush(): void {
    if (pendingIds.size) {
      const ids = [...pendingIds];
      pendingIds.clear();
      for (const id of ids) {
        const s = idListeners.get(id);
        if (s) for (const cb of [...s]) cb();
      }
    }
    if (pendingEdges.size) {
      const ids = [...pendingEdges];
      pendingEdges.clear();
      for (const id of ids) {
        const s = edgeListeners.get(id);
        if (s) for (const cb of [...s]) cb();
      }
    }
    if (pendingGlobal) {
      pendingGlobal = false;
      for (const cb of [...globalListeners]) cb();
    }
    if (pendingMeasured) {
      pendingMeasured = false;
      for (const cb of [...measuredListeners]) cb();
    }
  }

  function rebuild(s: IndexedState): void {
    const prev = idx;
    const t0 = performance.now();
    const next = buildCanvasIndex(s.id, s.nodes, s.edges, prev);
    perf.count("indexBuilds");
    perf.span("canvasIndex.build", performance.now() - t0);
    idx = next;
    for (const [id, n] of next.nodeById) {
      if (prev.nodeById.get(id) !== n || prev.contentById.get(id) !== next.contentById.get(id) || prev.factsById.get(id) !== next.factsById.get(id)) pendingIds.add(id);
    }
    for (const id of prev.nodeById.keys()) if (!next.nodeById.has(id)) pendingIds.add(id);
    for (const [id, f] of next.edgeFactsById) if (prev.edgeFactsById.get(id) !== f) pendingEdges.add(id);
    for (const id of prev.edgeFactsById.keys()) if (!next.edgeFactsById.has(id)) pendingEdges.add(id);
    pendingGlobal = true;
    if (next.measuredCount !== prev.measuredCount) pendingMeasured = true;
  }

  /** geometry / selection / none: swap the moved entries in place, recompute only what selection touches */
  function patch(s: IndexedState, d: Diff): void {
    const nodeById = idx.nodeById as Map<string, Node>;
    const edgeById = idx.edgeById as Map<string, Edge>;
    const factsById = idx.factsById as Map<string, NodeFacts>;
    const edgeFactsById = idx.edgeFactsById as Map<string, EdgeFacts>;
    let measuredCount = idx.measuredCount;
    for (const i of d.movedNodes) {
      const n = s.nodes[i];
      const was = idx.nodes[i];
      if (nodeById.get(n.id) === was) nodeById.set(n.id, n); // a duplicate id keeps the first one
      if (!!n.measured !== !!was.measured) measuredCount += n.measured ? 1 : -1;
      pendingIds.add(n.id);
    }
    if (measuredCount !== idx.measuredCount) pendingMeasured = true;
    for (const i of d.movedEdges) {
      const e = s.edges[i];
      if (edgeById.get(e.id) === idx.edges[i]) edgeById.set(e.id, e);
    }
    let selectedIds = idx.selectedIds;
    let keys = idx.keys;
    if (d.selectionFlips.length) {
      const touched = new Set<string>();
      for (const id of d.selectionFlips) {
        const f = factsById.get(id);
        const n = nodeById.get(id);
        if (f && n && f.selected !== !!n.selected) factsById.set(id, { ...f, selected: !!n.selected });
        for (const eid of idx.edgesByNode.get(id) ?? []) touched.add(eid);
      }
      for (const eid of touched) {
        const e = edgeById.get(eid);
        if (!e) continue;
        const f = !!nodeById.get(e.source)?.selected || !!nodeById.get(e.target)?.selected ? EDGE_LIT : EDGE_DIM;
        if (edgeFactsById.get(eid) !== f) {
          edgeFactsById.set(eid, f);
          pendingEdges.add(eid);
        }
      }
      const sel: string[] = [];
      for (const n of s.nodes) if (n.selected) sel.push(n.id);
      selectedIds = sel;
      const selectedKey = sel.join(KEY_SEP);
      if (selectedKey !== keys.selectedKey) keys = { ...keys, selectedKey, selectedCount: sel.length };
    }
    const selectionMoved = d.cls === "selection";
    idx = {
      ...idx,
      nodes: s.nodes,
      edges: s.edges,
      selectedIds,
      keys,
      selectionVersion: idx.selectionVersion + (selectionMoved ? 1 : 0),
      measuredCount,
    };
    if (selectionMoved) pendingGlobal = true;
  }

  /** bring the index up to the store's state; queue the notifications */
  function sync(s: IndexedState): void {
    if (s.nodes === idx.nodes && s.edges === idx.edges && s.id === idx.canvasId) return;
    if (s.id !== idx.canvasId) return rebuild(s);
    const d = diff(idx, s.nodes, s.edges);
    if (d.cls === "structure") rebuild(s);
    else patch(s, d);
  }

  function refreshExt(ids?: readonly string[]): void {
    if (source) sync(source.getState());
    const factsById = idx.factsById as Map<string, NodeFacts>;
    const targets = ids ?? [...idx.nodeById.keys()];
    for (const id of targets) {
      const n = idx.nodeById.get(id);
      const f = factsById.get(id);
      if (!n || !f) continue;
      const ext = extOf(n);
      if (sameExt(f.ext, ext)) continue;
      factsById.set(id, { ...f, ext });
      pendingIds.add(id);
    }
    flush();
  }
  const self = { refreshExt };

  let lastPoolKey: string | null = null; // null = nothing announced for this canvas yet, so an EMPTY pool after a switch still announces

  return {
    current() {
      if (source) sync(source.getState());
      return idx;
    },
    subscribe(cb) {
      globalListeners.add(cb);
      return () => void globalListeners.delete(cb);
    },
    subscribeId: (id, cb) => addTo(idListeners, id, cb),
    subscribeEdge: (id, cb) => addTo(edgeListeners, id, cb),
    subscribeMeasured(cb) {
      measuredListeners.add(cb);
      return () => void measuredListeners.delete(cb);
    },
    bind(store, opts) {
      source = store;
      liveServices.add(self);
      lastPoolKey = null;
      rebuild(store.getState()); // a fresh index of the bound store (never a patch over another store's maps)
      flush();
      const off = store.subscribe((s, prev) => {
        // a pending pool announcement of the OLD canvas is delivered now, still correctly attributed
        if (opts?.announcePool && prev.id && s.id !== prev.id) {
          eventHub.flushThrottledKey(`studio.poolChanged:${prev.id}`);
          lastPoolKey = null;
        }
        sync(s);
        flush();
        if (!opts?.announcePool || !s.id || s.nodes === prev.nodes) return;
        const { poolKey, poolIds: ids } = idx.keys;
        if (poolKey === lastPoolKey) return;
        lastPoolKey = poolKey;
        eventHub.emitThrottled(`studio.poolChanged:${s.id}`, "studio.poolChanged", { canvasId: s.id, nodeIds: [...ids] }, { canvasId: s.id }, 100);
      });
      return () => {
        off();
        liveServices.delete(self);
        if (source === store) source = null;
      };
    },
  };
}

/** The live index of THE canvas store (bound by canvasStore.ts at its evaluation). */
export const canvasIndex: CanvasIndexService = createCanvasIndexService();

/** canvasStore.ts calls this once, right after the live store exists: the ONE derived-facts subscription, and the pool announcer. */
export function bindCanvasIndex(store: IndexSource): () => void {
  return canvasIndex.bind(store, { announcePool: true });
}

/**
 * A plugin's per-node facts (`facts.ext[provider.id]`). The provider's `get` runs for every node of its
 * `types` on each structure change and for the ids its `subscribe` callback names; only ids whose value
 * changed (compared structurally) are notified. Returns the disposer (which removes the facts again).
 */
export function registerNodeFacts(p: NodeFactsProvider): () => void {
  if (!p.id || providers.some((x) => x.id === p.id)) throw new Error(`registerNodeFacts: "${p.id}" is empty or already registered`);
  providers.push(p);
  const off = p.subscribe((ids) => {
    for (const s of liveServices) s.refreshExt(ids);
  });
  for (const s of liveServices) s.refreshExt();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    off();
    const i = providers.indexOf(p);
    if (i >= 0) providers.splice(i, 1);
    for (const s of liveServices) s.refreshExt();
  };
}
