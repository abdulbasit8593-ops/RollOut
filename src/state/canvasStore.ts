/**
 * State of the ONE canvas currently on screen: its nodes, edges, name,
 * viewport, and the undo/redo history. Switching tabs swaps this store's
 * contents (see state/controller.ts).
 *
 * History model: we push a snapshot of {nodes, edges} BEFORE every discrete
 * mutation (add, delete, connect, duplicate, drag-start, prompt commit,
 * hydration is NOT snapshotted — it's background data arriving, not a user
 * action). Undo pops from `past`, redo from `future`.
 *
 * A canvas DRAWN FROM A PLAN (`derivedFrom`, SCHEMA_VERSION 15) is the plan
 * builder's: the bus refuses every `structural` command there, and this
 * store's one setState backstops it — outside `withDerivedWrite`, a write that
 * changes the set of node ids or edge ids throws DERIVED_CANVAS and writes
 * nothing. Positions, selection, measurements and data stay free.
 */
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type Viewport,
  type XYPosition,
} from "@xyflow/react";
import { createStore, type StateCreator, type StoreApi } from "zustand/vanilla";
import { useStore as useZustand } from "zustand";
import { SCHEMA_VERSION, type AssetNodeData, type CanvasDoc, type DerivedFrom, type DroppedFile, type GenKind, type GenNodeData, type LegacyGenKind } from "../types";
import { noteSnapshot } from "../kernel/commands/bus";
import { DERIVED_CANVAS_DETAIL, DERIVED_CANVAS_MESSAGE, KernelError } from "../kernel/protocol/errors";
import { eventHub } from "../kernel/events/hub";
import { perf } from "../debug/perf";
import { bindCanvasIndex } from "./canvasIndex";
import { commitContent, contentDiff, persistedEdge, type Committed, type ContentState } from "./contentRev";
import { newId } from "../utils/ids";
import { kindFromName } from "../utils/format";
import { gridPositions } from "../media/gridPlace";
import { buildEdgeForConnection } from "../canvas/edgeRules";
import "../canvas/nodeManifests"; // the six core manifests register at module evaluation
import { capacityConflicts, defaultsFor, onNodeTypesChanged } from "../kernel/registry/nodeTypes";
import { createNode, normalizeNodes, rederiveChanged, stripDerived, withDataPatch } from "../canvas/createNode";
import { bindAppPatchQueue, createPatchQueue, patchQueueOf } from "./patchQueue";
import { carrySettled, OutcomeLedger, type LedgerEntry } from "./outcomeCarry";

/**
 * Feature modules can subscribe to "a user just drew a connection" without
 * the store importing them (avoids an import cycle).
 */
type EdgeCreatedListener = (edge: Edge) => void;
const edgeCreatedListeners: EdgeCreatedListener[] = [];
export function onEdgeCreated(fn: EdgeCreatedListener): void {
  edgeCreatedListeners.push(fn);
}
function notifyEdgeCreated(edge: Edge): void {
  queueMicrotask(() => edgeCreatedListeners.forEach((fn) => fn(edge)));
}

const HISTORY_LIMIT = 50;
/** How far duplicated / pasted nodes are offset from their originals. */
export const DUPLICATE_OFFSET = 28;

/** One node's merged background patch, as the patch queue hands it to `applyNodePatches` (rebuild step C4). */
export interface NodePatchBody {
  data?: Record<string, unknown>;
  size?: { width: number; height: number };
}

interface Snap {
  nodes: Node[];
  edges: Edge[];
}

export interface CanvasState {
  id: string | null;
  name: string;
  projectId?: string;
  /** set when this canvas is DRAWN FROM A PLAN (the document's `derivedFrom`): structure writes need `withDerivedWrite` */
  derivedFrom?: DerivedFrom;
  nodes: Node[];
  edges: Edge[];
  viewport: Viewport;
  past: Snap[];
  future: Snap[];
  /**
   * Counts CONTENT changes (rebuild step C3): the store's setState derives it from `contentDiff` — one bump per
   * write that changed a node's or edge's content, the order, the name or the project; never a selection, a
   * measurement, a drag frame, an edge remap or a viewport move. The controller autosaves on it and
   * `canvas.changed` announces it. `loadDoc` / `reset` set it to 0 (an explicit `rev` in a write resets the
   * content baseline); no action ever writes it otherwise.
   */
  rev: number;

  // React Flow plumbing
  onNodesChange: (changes: NodeChange[]) => void;
  onEdgesChange: (changes: EdgeChange[]) => void;
  onConnect: (conn: Connection) => void;
  setViewport: (v: Viewport) => void;

  // history
  snapshot: () => void;
  /** undo / redo restore user edits only: a run outcome that settled since (`lastRun` + the keys it wrote) is carried across (I5, outcomeCarry.ts) */
  undo: () => void;
  redo: () => void;
  /**
   * The node status standard (C6): remember an outcome the open canvas received (the settle sink calls it) —
   * undo / redo consult it for a card that was not on the canvas when its run settled. Cleared by loadDoc / reset.
   */
  recordOutcome: (nodeId: string, entry: LedgerEntry) => void;

  /**
   * Generic graph mutation used by feature code (gen/genFeature.ts).
   * Takes an undo snapshot by default; pass { snapshot: false } for
   * background updates (status hydration, layout nudges).
   */
  mutate: (
    fn: (draft: { nodes: Node[]; edges: Edge[] }) => { nodes: Node[]; edges: Edge[] } | void,
    opts?: { snapshot?: boolean },
  ) => void;
  /** Patch one node's data without an undo snapshot (a user setting like py.setParams; background facts go through queueNodePatch). */
  updateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  /**
   * The patch queue's ONE commit (rebuild step C4, src/state/patchQueue.ts): every patched node in ONE set —
   * keys whose value is already there are skipped (a patch that changes nothing writes nothing and moves no
   * `rev`), a declared type's geometry re-derives. No undo snapshot: background data arriving. It announces
   * no status: a card's status is its run's (the registry) or its lastRun's (the settle announces
   * `node.statusChanged` after the one writer's write). Background writers call `queueNodePatch`, never this.
   */
  applyNodePatches: (patches: ReadonlyMap<string, NodePatchBody>) => void;

  // mutations (each takes its own snapshot)
  rename: (name: string) => void;
  addGenNode: (kind: GenKind | LegacyGenKind, pos: XYPosition) => string;
  addTextNode: (pos: XYPosition) => string;
  addAssetPlaceholders: (
    files: DroppedFile[],
    origin: XYPosition,
    positions?: XYPosition[],
  ) => { nodeId: string; file: DroppedFile }[];
  commitPrompt: (nodeId: string, prompt: string) => void;
  deleteSelected: () => void;
  /** A drag ended: any node React Flow left with `dragging: true` (a pointer lost mid-drag) is released, so its
   *  new position becomes content. A no-op when React Flow already sent `dragging: false`. */
  commitDrag: () => void;
  duplicateSelected: () => void;
  selectAll: () => void;
  clearSelection: () => void;

  // document lifecycle
  loadDoc: (doc: CanvasDoc) => void;
  serialize: () => CanvasDoc;
  /** Back to the pristine store (project left): id null closes the autosave gate (C3). */
  reset: () => void;
}

/** The settings every generator carries from birth — the ONE definition, read from the node-type
 *  manifest (Phase 6, H7; addGenNode and spawnGens write it; canvasBuilder writes its own stamped variant). */
export function defaultGenData(kind: GenKind | LegacyGenKind): GenNodeData {
  return defaultsFor(kind) as GenNodeData; // defaultsFor resolves v6 aliases
}

/** Two views are the same when x, y and zoom are (a React Flow onMoveEnd hands back a NEW object for the same view). */
export function sameViewport(a: Viewport | null | undefined, b: Viewport | null | undefined): boolean {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.zoom === b.zoom);
}

/** Structured deep copy — nodes/edges are plain JSON-ish objects. */
function snap(nodes: Node[], edges: Edge[]): Snap {
  return structuredClone({ nodes, edges });
}

type SetState = StoreApi<CanvasState>["setState"];

/** how many `withDerivedWrite` calls are running right now (a counter: the door is re-entrant) */
let derivedWriteDepth = 0;

/**
 * The plan builder's door (core change 1 of the harness): inside `fn`, a write may change the set of cards and
 * arrows of a canvas drawn from a plan. SYNCHRONOUS — only the writes `fn` makes before it returns count —
 * and re-entrant; the door closes again when `fn` returns or throws. Returns what `fn` returns.
 */
export function withDerivedWrite<T>(fn: () => T): T {
  derivedWriteDepth++;
  try {
    return fn();
  } finally {
    derivedWriteDepth--;
  }
}

/** the same ids, in any order (a reorder is not a structure change) — the same-order fast path costs one id compare per item */
function sameIdSet(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  let i = 0;
  while (i < a.length && a[i].id === b[i].id) i++;
  if (i === a.length) return true;
  const ids = new Set(a.map((x) => x.id));
  const seen = new Set<string>();
  for (const x of b) {
    if (!ids.has(x.id)) return false;
    seen.add(x.id);
  }
  return seen.size === ids.size;
}

/**
 * The store's ONE setState (every action and every outside `canvasStore.setState` goes through it): a write that
 * carries `rev` is a new baseline (load / reset), anything else gets `rev + 1` when `contentDiff` says the
 * content moved, and keeps `rev` otherwise.
 *
 * The derived-canvas BACKSTOP lives here too: while the CURRENT document is drawn from a plan, a write outside
 * `withDerivedWrite` that would change the set of node ids or edge ids throws DERIVED_CANVAS and writes nothing.
 * A baseline write (load / reset) is exempt, and so are undo / redo (they restore — the actions open the door).
 */
function contentRevSet(raw: SetState, get: () => CanvasState, committed: { current: Committed | null }): SetState {
  return ((partial: CanvasState | Partial<CanvasState> | ((s: CanvasState) => CanvasState | Partial<CanvasState>), replace?: boolean) => {
    const s = get();
    const out = typeof partial === "function" ? partial(s) : partial;
    if (out === s || out == null) return;
    const write = (x: Partial<CanvasState>): void => (replace ? raw(x as CanvasState, true) : raw(x));
    const next: ContentState = {
      nodes: out.nodes ?? (replace ? [] : s.nodes),
      edges: out.edges ?? (replace ? [] : s.edges),
      name: "name" in out ? (out.name as string) : s.name,
      projectId: "projectId" in out ? out.projectId : s.projectId,
      derivedFrom: "derivedFrom" in out ? out.derivedFrom : s.derivedFrom,
    };
    if ("rev" in out) {
      committed.current = commitContent(next); // a load / reset: the new baseline, at the rev it names
      write(out);
      return;
    }
    if (s.derivedFrom && derivedWriteDepth === 0 && (!sameIdSet(s.nodes, next.nodes) || !sameIdSet(s.edges, next.edges))) {
      throw new KernelError("DERIVED_CANVAS", DERIVED_CANVAS_MESSAGE, DERIVED_CANVAS_DETAIL);
    }
    const d = contentDiff((committed.current ??= commitContent(s)), next);
    const bumped = s.rev + 1;
    write(d.changed ? { ...out, rev: bumped } : out);
  }) as SetState;
}

/** The middleware that installs `contentRevSet` as the store's setState — for the actions AND for `api.setState`. */
function withContentRev(creator: StateCreator<CanvasState>): StateCreator<CanvasState> {
  return (rawSet, get, api) => {
    const set = contentRevSet(rawSet, get, { current: null });
    api.setState = set;
    return creator(set, get, api);
  };
}

export function createCanvasStore(): StoreApi<CanvasState> {
  return createStore<CanvasState>(withContentRev((set, get, api) => {
    // C4: this store's background patch queue; every forced flush below is `flushPatches()`
    const patches = createPatchQueue(api);
    const flushPatches = (): void => patches.flush();
    // C6: the outcomes this canvas received, by node id (undo / redo carry them onto a card restored without its current twin)
    const ledger = new OutcomeLedger();
    return {
    id: null,
    name: "Canvas 1",
    projectId: undefined,
    derivedFrom: undefined,
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    past: [],
    future: [],
    rev: 0,

    onNodesChange: (changes) => {
      let measured = 0;
      for (const c of changes) if (c.type === "dimensions") measured++;
      if (measured) perf.count("rfDimensionChanges", measured); // the bench's tab-return / open probe: how many nodes React Flow re-measured
      set((s) => ({ nodes: applyNodeChanges(changes, s.nodes) }));
    },
    onEdgesChange: (changes) =>
      set((s) => ({ edges: applyEdgeChanges(changes, s.edges) })),
    onConnect: (conn) => {
      const edge = buildEdgeForConnection(conn, get().nodes);
      if (!edge) return;
      // one connection per (source, target, kind, slot) — the registry's capacity rule (Phase 6, H8)
      if (capacityConflicts(edge, get().edges, get().nodes.find((n) => n.id === edge.target)?.type).duplicate) return;
      get().snapshot();
      set((s) => ({ edges: [...s.edges, edge] }));
      notifyEdgeCreated(edge); // genFeature's listener — its microtask is queued FIRST, so it runs before hub subscribers (E6)
      if (!get().id) return; // factory stores (tests) stay silent, like canvas.changed and node.statusChanged
      eventHub.emit(
        "canvas.edgeCreated",
        {
          canvasId: get().id,
          edgeId: edge.id,
          source: edge.source,
          target: edge.target,
          kind: (edge.data as { kind?: string } | undefined)?.kind,
          slot: (edge.data as { slot?: string } | undefined)?.slot,
        },
        get().id ? { canvasId: get().id! } : undefined,
      );
    },
    setViewport: (v) => set((s) => (sameViewport(s.viewport, v) ? s : { viewport: v })), // C3: an equal view (React Flow's onMoveEnd after an open restores it) is no write at all; 2026-09-18: a pan / zoom is not a content change — no rev, no canvas.changed, no autosave burst (the controller saves the viewport on its own slow timer)

    mutate: (fn, opts) => {
      if (opts?.snapshot !== false) get().snapshot();
      else flushPatches(); // a queued background patch lands BEFORE this write (the order of writes to one key is kept)
      const before = get().nodes;
      const draft = { nodes: [...before], edges: [...get().edges] };
      const out = fn(draft) ?? draft;
      // N2: an added or changed node of a DECLARED type gets its geometry from createNode's rules (never the caller's)
      set({ nodes: rederiveChanged(before, out.nodes), edges: out.edges });
    },
    updateNodeData: (nodeId, patch) => {
      flushPatches(); // a queued background patch lands BEFORE this write (the order of writes to one key is kept)
      set((s) => {
        // C4 (data plane R3): one lookup + one array copy (no per-node closure map); an unknown id writes nothing
        const i = s.nodes.findIndex((n) => n.id === nodeId);
        if (i < 0) return s;
        const nodes = s.nodes.slice();
        const n = s.nodes[i];
        // N2: a patch that touches a size field (a probe's pixel size, an aspect) re-derives the declared box
        nodes[i] = withDataPatch(n, patch);
        return { nodes };
      });
    },

    applyNodePatches: (patchMap) => {
      if (patchMap.size === 0) return;
      set((s) => {
        let out: Node[] | null = null;
        for (let i = 0; i < s.nodes.length; i++) {
          const n = s.nodes[i];
          const p = patchMap.get(n.id);
          if (!p) continue;
          const next = patchedNode(n, p);
          if (next === n) continue;
          (out ??= s.nodes.slice())[i] = next;
        }
        // N2: a changed size field or box re-derives a DECLARED type's geometry (createNode's rules, never the patch's)
        return out ? { nodes: rederiveChanged(s.nodes, out) } : s;
      });
    },

    snapshot: () => {
      noteSnapshot(); // Phase 2 double-snapshot guard (dev warning only)
      flushPatches(); // C4: an undo step never loses a status that arrived this frame (a drag start is a snapshot too)
      set((s) => ({
        past: [...s.past.slice(-(HISTORY_LIMIT - 1)), snap(s.nodes, s.edges)],
        future: [],
      }));
    },
    undo: () => {
      flushPatches(); // C4: the present goes onto `future` WITH this frame's background patches (a redo must not lose a status)
      // a restore, never a new structure: exempt from the derived-canvas backstop (like loadDoc / reset)
      withDerivedWrite(() =>
        set((s) => {
          const prev = s.past[s.past.length - 1];
          if (!prev) return s;
          return {
            past: s.past.slice(0, -1),
            future: [...s.future, snap(s.nodes, s.edges)],
            // C6 (I5): the current run outcomes survive the restore; N2: a snapshot taken before a node type changed its declared size re-derives
            nodes: normalizeNodes(carrySettled(prev.nodes, s.nodes, ledger)),
            edges: prev.edges,
          };
        }),
      );
    },
    redo: () => {
      flushPatches(); // C4: the present goes onto `past` WITH this frame's background patches (an undo must not lose a status)
      withDerivedWrite(() =>
        set((s) => {
          const next = s.future[s.future.length - 1];
          if (!next) return s;
          return {
            future: s.future.slice(0, -1),
            past: [...s.past, snap(s.nodes, s.edges)],
            nodes: normalizeNodes(carrySettled(next.nodes, s.nodes, ledger)),
            edges: next.edges,
          };
        }),
      );
    },

    recordOutcome: (nodeId, entry) => ledger.record(nodeId, entry),

    rename: (name) => set((s) => ({ name: name.trim() || s.name })),

    addGenNode: (kind, pos) => {
      get().snapshot();
      // v6 (FP1-1): a legacy id ("imageGen") normalizes to the canonical registered type (createNode resolves the
      // alias); the id PREFIX stays namespace-free ("imageGen_…"). F3: the box (440x212), the ports and the
      // settings every generator carries from birth all come from its manifest.
      const node = createNode(kind, cascadeFrom(pos, get().nodes));
      set((s) => ({ nodes: [...s.nodes, node] }));
      return node.id;
    },

    addTextNode: (pos) => {
      get().snapshot();
      // the label's box and defaults ({ text: "" }) come from its manifest (auto size: the rule's smallest box until the shell measures it)
      const node = createNode("text", cascadeFrom(pos, get().nodes), {}, { selected: true });
      set((s) => ({
        nodes: [...s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node],
      }));
      return node.id;
    },

    addAssetPlaceholders: (files, origin, positions) => {
      if (files.length === 0) return [];
      get().snapshot();
      const spots = positions ?? gridPositions(files.length, origin);
      const existingPaths = new Set(
        get()
          .nodes.filter((n) => n.type === "asset")
          .map((n) => (n.data as AssetNodeData).path),
      );
      const created: { nodeId: string; file: DroppedFile }[] = [];
      const nodes: Node[] = files.map((f, i) => {
        // S5 (the status standard): the kind from the file name and the media FACT that the metadata is not read
        // yet — no status word; the ingest probe's settle (settleNodeRun) deletes needsProbe or sets unreadable
        const data: AssetNodeData = {
          path: f.path,
          name: f.name,
          kind: kindFromName(f.name) ?? "video",
          needsProbe: true,
          ephemeral: f.ephemeral,
          origin: "uploaded",
          dup: existingPaths.has(f.path) || undefined,
        };
        existingPaths.add(f.path);
        // F2a: the box is the manifest's (the pending box until the probe knows the pixel size), the ports its port layout
        const node = createNode("asset", spots[i], data as unknown as Record<string, unknown>);
        created.push({ nodeId: node.id, file: f });
        return node;
      });
      set((s) => ({ nodes: [...s.nodes, ...nodes] }));
      return created;
    },

    commitPrompt: (nodeId, prompt) => {
      const node = get().nodes.find((n) => n.id === nodeId);
      if (!node || (node.data as { prompt?: string }).prompt === prompt) return;
      get().snapshot();
      set((s) => ({
        nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt } } : n)),
      }));
    },

    commitDrag: () => {
      if (!get().nodes.some((n) => n.dragging)) return;
      set((s) => ({ nodes: s.nodes.map((n) => (n.dragging ? { ...n, dragging: false } : n)) }));
    },

    deleteSelected: () => {
      const { nodes, edges } = get();
      const doomed = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
      const doomedEdges = edges.filter((e) => e.selected || doomed.has(e.source) || doomed.has(e.target));
      if (doomed.size === 0 && doomedEdges.length === 0) return;
      get().snapshot();
      const doomedEdgeIds = new Set(doomedEdges.map((e) => e.id));
      set((s) => ({
        nodes: s.nodes.filter((n) => !doomed.has(n.id)),
        edges: s.edges.filter((e) => !doomedEdgeIds.has(e.id)),
      }));
    },

    duplicateSelected: () => {
      const { nodes, edges } = get();
      const selected = nodes.filter((n) => n.selected);
      if (selected.length === 0) return;
      get().snapshot();
      const idMap = new Map<string, string>();
      const clones: Node[] = selected.map((n) => {
        const id = newId(n.type ?? "node");
        idMap.set(n.id, id);
        return {
          ...structuredClone(n),
          id,
          selected: true,
          position: { x: n.position.x + DUPLICATE_OFFSET, y: n.position.y + DUPLICATE_OFFSET },
        };
      });
      // Only edges fully inside the selection travel with the copy.
      const edgeClones: Edge[] = edges
        .filter((e) => idMap.has(e.source) && idMap.has(e.target))
        .map((e) => ({
          ...structuredClone(e),
          id: newId("edge"),
          source: idMap.get(e.source)!,
          target: idMap.get(e.target)!,
          selected: false,
        }));
      set((s) => ({
        nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...normalizeNodes(clones)],
        edges: [...s.edges, ...edgeClones],
      }));
    },

    selectAll: () =>
      set((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: true })),
        edges: s.edges.map((e) => ({ ...e, selected: true })),
      })),
    clearSelection: () =>
      set((s) => ({
        nodes: s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
        edges: s.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
      })),

    loadDoc: (doc) => {
      flushPatches(); // C4: what the OLD canvas's background work queued lands on the old canvas, before it goes
      ledger.clear(); // C6: the outcome ledger belongs to the canvas that leaves
      // N2: the declared geometry is derived in memory at load (width / height / measured / handles) — still the
      // ONE write of an open, at rev 0; nothing is saved because of it (a saved size is only a cache)
      const t0 = performance.now();
      const nodes = normalizeNodes(doc.nodes);
      perf.span("canvas.normalize", performance.now() - t0);
      set({
        id: doc.id,
        name: doc.name,
        projectId: doc.projectId,
        derivedFrom: doc.derivedFrom, // v15: undefined for a free canvas (clears the previous canvas's flag)
        nodes,
        edges: doc.edges,
        viewport: doc.viewport,
        past: [],
        future: [],
        rev: 0,
      });
    },

    serialize: () => {
      flushPatches(); // C4: a save carries this frame's background patches
      const s = get();
      // C3 (SCHEMA_VERSION 11): React Flow's transient keys are session state, never document data; N2: the
      // declared geometry's cache (measured, handles) is derived at every load, never saved (stripDerived);
      // v15: `derivedFrom` only when the canvas is drawn from a plan (a free canvas keeps its eight keys)
      return {
        projectId: get().projectId,
        schemaVersion: SCHEMA_VERSION,
        id: s.id ?? newId("canvas"),
        name: s.name,
        viewport: s.viewport,
        nodes: s.nodes.map(stripDerived),
        edges: s.edges.map(persistedEdge),
        updatedAt: Date.now(),
        ...(s.derivedFrom ? { derivedFrom: s.derivedFrom } : {}),
      };
    },

    reset: () => {
      flushPatches(); // C4: the leaving canvas's queued patches land first (a patch captured for it arriving later is dropped)
      ledger.clear();
      set({ id: null, name: "Canvas 1", projectId: undefined, derivedFrom: undefined, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, past: [], future: [], rev: 0 });
    },
    };
  }));
}

/**
 * `n` with a merged background patch — the SAME node when every value is already there (no write, no rev: C3's
 * identity rule). A value `undefined` DELETES the key (the settle's "this fact no longer holds", C6).
 */
function patchedNode(n: Node, p: NodePatchBody): Node {
  let data: Record<string, unknown> | null = null;
  if (p.data) {
    const cur = n.data as Record<string, unknown>;
    for (const k in p.data) {
      const v = p.data[k];
      if (v === undefined) {
        if (k in cur) delete (data ??= { ...cur })[k];
      } else if (!Object.is(cur[k], v)) (data ??= { ...cur })[k] = v;
    }
  }
  const sized = !!p.size && (n.width !== p.size.width || n.height !== p.size.height);
  if (!data && !sized) return n;
  return { ...n, ...(data ? { data } : {}), ...(sized ? { width: p.size!.width, height: p.size!.height } : {}) };
}

/** The app's single live instance. Tests call createCanvasStore() themselves. */

/** New nodes cascade instead of stacking: nudge down-right until the spot
 *  isn't already occupied by another node's top-left corner. */
export function cascadeFrom(pos: XYPosition, nodes: Node[]): XYPosition {
  let p = { ...pos };
  for (let i = 0; i < 16; i++) {
    const occupied = nodes.some((n) => Math.abs(n.position.x - p.x) < 24 && Math.abs(n.position.y - p.y) < 24);
    if (!occupied) return p;
    p = { x: p.x + 32, y: p.y + 32 };
  }
  return p;
}

export const canvasStore = createCanvasStore();
// C4: queueNodePatch / flushNodePatches act on this store's queue
bindAppPatchQueue(patchQueueOf(canvasStore)!);

/** Is the canvas on screen DRAWN FROM A PLAN? The bus asks it (the `isDerivedCanvasOpen` hook) before a `structural` command. */
export function isDerivedCanvasOpen(): boolean {
  const s = canvasStore.getState();
  return s.id !== null && !!s.derivedFrom;
}

// Rebuild step C2a: the graph index is the FIRST subscriber, so every later subscriber (and every handler)
// reads a current `canvasIndex.current()`. It is also the one studio.poolChanged announcer (the ready-media
// id set, compared on structure changes only — never a poolIds scan per drag frame).
bindCanvasIndex(canvasStore);

/**
 * Node standard S3 (rebuild step N2): when a node type is registered, replaced or removed (a plugin switched on
 * or off), the open canvas's nodes of a DECLARED type re-derive their geometry — a background patch: no undo
 * snapshot. A node whose type is not registered is left as it is (I20); nothing is written when nothing moved.
 * Returns the disposer (tests arm their own store).
 */
export function armGeometryRenormalize(store: StoreApi<CanvasState>): () => void {
  return onNodeTypesChanged(() => {
    const nodes = store.getState().nodes;
    const next = normalizeNodes(nodes);
    if (next !== nodes) store.setState({ nodes: next });
  });
}
armGeometryRenormalize(canvasStore);

// Phase 3: the ONE canvas the app shows announces "its content changed" —
// throttled (a stream of hydration writes, C9), gated on a stable id (loadDoc
// sets rev back to 0 and changes the id; reset() clears it; the
// createCanvasStore() test factory never reaches this subscription). Since
// rebuild step C3 rev counts content only (contentRev.ts): a selection click,
// a measurement, a drag frame, an edge remap or a viewport move never moves it.
canvasStore.subscribe((s, prev) => {
  perf.count("storeUpdates"); // 2026-09-18: the HUD's store/s
  if (s.rev > prev.rev) perf.count("contentRevs"); // the autosave's signal, counted for the bench
});
canvasStore.subscribe((s, prev) => {
  // A pending throttled change of the OLD canvas is delivered NOW (still correctly
  // attributed), not up to 100 ms later when another canvas is already open (review S2).
  if (prev.id && s.id !== prev.id) eventHub.flushThrottledKey(`canvas.changed:${prev.id}`);
  if (s.id && s.id === prev.id && s.rev > prev.rev) {
    eventHub.emitThrottled(`canvas.changed:${s.id}`, "canvas.changed", { canvasId: s.id, rev: s.rev, reason: "store" }, { canvasId: s.id }, 100);
  }
});

/** React hook over the vanilla store. */
export function useCanvas<T>(selector: (s: CanvasState) => T): T {
  return useZustand(canvasStore, selector);
}

/**
 * Calls back whenever the committed viewport changed (a move ended, a canvas
 * opened) — the one door outside src/state to the store's view (the settled
 * view, src/canvas/settledZoom.ts). Returns the unsubscribe.
 */
export function subscribeViewport(cb: () => void): () => void {
  return canvasStore.subscribe((s, prev) => {
    if (s.viewport !== prev.viewport) cb();
  });
}
