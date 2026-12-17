/**
 * What counts as CONTENT on the canvas (rebuild step C3, data plane R4): the one
 * definition behind `rev`, the save and the load.
 *
 * - `rev` moves only when content moved. canvasStore's `setState` runs
 *   `contentDiff` against the last committed content and bumps `rev` once per
 *   write that changed it, so a selection click, a React Flow measurement, a
 *   drag frame, an edge remap or a viewport move never bumps it (and so never
 *   autosaves); an add / remove / reorder, a drag END, a data / type / size
 *   change, a rename, a change of the plan a canvas is drawn from
 *   (`derivedFrom`, SCHEMA_VERSION 15), an undo or a redo bumps it exactly once.
 * - The TRANSIENT keys are React Flow's per-session state on a node or edge.
 *   They are never document data: `serialize()` writes `persistedNode` /
 *   `persistedEdge` and `migrateDoc` strips them from every stored document
 *   (SCHEMA_VERSION 11).
 *
 * Pure: no store, no DOM, no clock. Tested by tests/canvasRev.test.ts.
 */
import type { Edge, Node } from "@xyflow/react";
import type { DerivedFrom } from "../types";

/** React Flow's per-session node state: selection, gesture flags, the DOM measurement and its derived handle geometry. */
export const TRANSIENT_NODE_KEYS = ["selected", "dragging", "resizing", "measured", "internals", "positionAbsolute", "handles"] as const;
/** An edge's selection is session state too. */
export const TRANSIENT_EDGE_KEYS = ["selected"] as const;

const NODE_TRANSIENT: ReadonlySet<string> = new Set(TRANSIENT_NODE_KEYS);
const EDGE_TRANSIENT: ReadonlySet<string> = new Set(TRANSIENT_EDGE_KEYS);

type Rec = Record<string, unknown>;

function samePosition(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const pa = a as { x?: unknown; y?: unknown } | undefined;
  const pb = b as { x?: unknown; y?: unknown } | undefined;
  return !!pa && !!pb && pa.x === pb.x && pa.y === pb.y;
}

/** Every own key but the transient ones is `===` (an absent key equals an undefined one); `position` compares by x / y. */
function sameContent(a: Rec, b: Rec, transient: ReadonlySet<string>): boolean {
  if (a === b) return true;
  for (const k in a) {
    if (transient.has(k)) continue;
    if (k === "position") {
      if (!samePosition(a[k], b[k])) return false;
      continue;
    }
    if (a[k] !== b[k]) return false;
  }
  for (const k in b) {
    if (transient.has(k) || k in a) continue;
    if (b[k] !== undefined) return false;
  }
  return true;
}

export function sameNodeContent(a: Node, b: Node): boolean {
  return sameContent(a as unknown as Rec, b as unknown as Rec, NODE_TRANSIENT);
}

export function sameEdgeContent(a: Edge, b: Edge): boolean {
  return sameContent(a as unknown as Rec, b as unknown as Rec, EDGE_TRANSIENT);
}

function strip<T>(x: T, transient: ReadonlySet<string>): T {
  const r = x as unknown as Rec;
  let has = false;
  for (const k in r) {
    if (transient.has(k)) {
      has = true;
      break;
    }
  }
  if (!has) return x; // the common case keeps its identity
  const out: Rec = {};
  for (const k in r) if (!transient.has(k)) out[k] = r[k];
  return out as T;
}

/** The node as a document stores it: every key but the transient ones, in the same order; the same object when it has none. */
export function persistedNode<N extends Node>(n: N): N {
  return strip(n, NODE_TRANSIENT);
}

/** The edge as a document stores it (no `selected`); the same object when it has none. */
export function persistedEdge<E extends Edge>(e: E): E {
  return strip(e, EDGE_TRANSIENT);
}

/** The content half of the canvas state: what a content diff reads. */
export interface ContentState {
  nodes: readonly Node[];
  edges: readonly Edge[];
  name: string;
  projectId?: string;
  /** the plan the canvas is drawn from (absent = a free canvas) */
  derivedFrom?: DerivedFrom;
}

/** Two `derivedFrom` values say the same thing (compared by value: the builder hands a new object every draw). */
function sameDerivedFrom(a: DerivedFrom | undefined, b: DerivedFrom | undefined): boolean {
  return a === b || (!!a && !!b && a.planId === b.planId && a.section === b.section && a.builtAt === b.builtAt);
}

/**
 * The last committed content. `byId` holds, per node id, the node object whose content was last committed — a
 * node mid-drag keeps its pre-drag entry until the drag ends. It is mutable on purpose: `contentDiff` keeps it
 * current, so an unchanged node costs one identity check on the next write.
 */
export interface Committed {
  byId: Map<string, Node>;
  ids: string[];
  nodes: readonly Node[];
  edgeById: Map<string, Edge>;
  edgeIds: string[];
  edges: readonly Edge[];
  name: string;
  projectId?: string;
  derivedFrom?: DerivedFrom;
}

export interface ContentDiff {
  changed: boolean;
  /** added or content-changed nodes */
  dirtyNodeIds: string[];
  removedNodeIds: string[];
  /** the node id sequence differs (an add, a remove or a reorder) */
  orderChanged: boolean;
  edgesChanged: boolean;
  /** the name, the project or the plan the canvas is drawn from changed */
  headerChanged: boolean;
}

/** A fresh baseline: `next` IS the committed content (a load, a reset). */
export function commitContent(next: ContentState): Committed {
  return {
    byId: new Map(next.nodes.map((n) => [n.id, n])),
    ids: next.nodes.map((n) => n.id),
    nodes: next.nodes,
    edgeById: new Map(next.edges.map((e) => [e.id, e])),
    edgeIds: next.edges.map((e) => e.id),
    edges: next.edges,
    name: next.name,
    projectId: next.projectId,
    derivedFrom: next.derivedFrom,
  };
}

/**
 * How `next` differs in CONTENT from `committed`, in one O(N + E) scan, and advances `committed` to `next`:
 * - a node with `dragging: true` is skipped (not content yet; it keeps its pre-drag committed entry, so the drag
 *   END — `dragging: false` at a new position — is the change);
 * - a content-equal node or edge refreshes its committed entry in place (the next write sees identity);
 * - transient keys (selection, measurement, gesture flags) never count; an edge remap `{...e}` never counts.
 */
export function contentDiff(committed: Committed, next: ContentState): ContentDiff {
  const d: ContentDiff = { changed: false, dirtyNodeIds: [], removedNodeIds: [], orderChanged: false, edgesChanged: false, headerChanged: false };

  if (next.nodes !== committed.nodes) {
    const nodes = next.nodes;
    const prevIds = committed.ids;
    let order = nodes.length !== prevIds.length;
    for (let i = 0; i < nodes.length; i++) {
      const b = nodes[i];
      if (!order && prevIds[i] !== b.id) order = true;
      const a = committed.byId.get(b.id);
      if (a === b) continue;
      if (a && b.dragging === true) continue; // a drag frame: not content yet (the pre-drag entry stays)
      if (!a || !sameNodeContent(a, b)) d.dirtyNodeIds.push(b.id); // added, or its content moved
      committed.byId.set(b.id, b);
    }
    if (order) {
      d.orderChanged = true;
      const now = new Set<string>();
      for (const n of nodes) now.add(n.id);
      for (const id of prevIds) if (!now.has(id)) d.removedNodeIds.push(id);
      const byId = new Map<string, Node>();
      for (const n of nodes) {
        const kept = n.dragging === true ? committed.byId.get(n.id) : undefined;
        byId.set(n.id, kept ?? n);
      }
      committed.byId = byId;
      committed.ids = nodes.map((n) => n.id);
    }
    committed.nodes = nodes;
  }

  if (next.edges !== committed.edges) {
    const edges = next.edges;
    let changed = edges.length !== committed.edgeIds.length;
    for (let i = 0; i < edges.length && !changed; i++) {
      const b = edges[i];
      if (committed.edgeIds[i] !== b.id) {
        changed = true;
        break;
      }
      const a = committed.edgeById.get(b.id);
      if (a === b) continue;
      if (a && sameEdgeContent(a, b)) committed.edgeById.set(b.id, b);
      else changed = true;
    }
    if (changed) {
      d.edgesChanged = true;
      committed.edgeById = new Map(edges.map((e) => [e.id, e]));
      committed.edgeIds = edges.map((e) => e.id);
    }
    committed.edges = edges;
  }

  if (next.name !== committed.name || next.projectId !== committed.projectId || !sameDerivedFrom(next.derivedFrom, committed.derivedFrom)) {
    d.headerChanged = true;
    committed.name = next.name;
    committed.projectId = next.projectId;
    committed.derivedFrom = next.derivedFrom;
  }

  d.changed = d.orderChanged || d.dirtyNodeIds.length > 0 || d.edgesChanged || d.headerChanged;
  return d;
}
