/**
 * The node factory (the node standard, S3): the ONE writer of a node's
 * `width`, `height`, `measured` and `handles` for every type whose manifest
 * declares `ui.size`. The numbers come from the pure geometry in
 * src/kernel/registry/nodeGeometry.ts (`sizeFor`, `portLayout`); this file
 * turns them into React Flow's shape.
 *
 * - `createNode(type, pos, data?, opts?)` — a new node: the manifest's defaults
 *   under `data`, and its declared geometry.
 * - `withGeometry(node, content?)` — re-derive after a data change; the SAME
 *   object back when nothing moved. `content` = an `auto` card's measured height.
 * - `normalizeNodes(nodes)` — load / import / duplicate / a type (re)registered:
 *   `withGeometry` for every node of a DECLARED type; the same array back when
 *   nothing moved.
 * - `stripDerived(node)` — the saved shape (no `measured`, no `handles`: they
 *   are derived; the one transient-key list is src/state/contentRev.ts).
 * - `handlesFor(places)` — React Flow's `NodeHandle[]` from the pure port
 *   places (kept app-side: src/kernel never imports @xyflow).
 *
 * What a declared node carries IN MEMORY: `width` / `height` = the declared
 * box, `measured` = the same box (React Flow 12.11's `updateNodeInternals`
 * then finds the DOM box equal to `measured` and skips its re-parse — no
 * `dimensions` change on mount), and — only when the type renders on the node
 * shell (`ui.size` + `ui.header`) — `handles` from the same `portLayout` the
 * shell's ports are drawn from, so React Flow never measures a handle and an
 * edge draws on frame 1. A legacy component draws its own `<Handle>`s where
 * its CSS puts them, so it never gets declared handles (they would disagree).
 *
 * The rules this file keeps:
 * - A type with no `ui.size` (an installed apiVersion-1 plugin) is returned
 *   by IDENTITY: its
 *   stored size and React Flow's measurement stay as they are.
 * - A node whose type is not registered (I20) is returned by identity, byte for
 *   byte. The one exception is in memory only: a node that still carries the
 *   declared `handles` of a type that stopped declaring its geometry while the
 *   canvas was open loses `handles` + `measured`, so React Flow measures it again.
 * - `node.data` is never touched: not copied, not added to, not rewritten.
 * - Everything is pure and idempotent: normalize(normalize(x)) is normalize(x).
 */
import { Position, type Node, type NodeHandle, type XYPosition } from "@xyflow/react";
import type { NodeTypeManifest } from "../kernel/protocol/manifests";
import type { SizePolicy } from "../kernel/protocol/nodeUi";
import { KernelError } from "../kernel/protocol/errors";
import { defaultsFor, getNodeType } from "../kernel/registry/nodeTypes";
import { PORT, portLayout, resolveSize, sizeDeps, sizeFor, type PortPlace, type PortSide } from "../kernel/registry/nodeGeometry";
import { persistedNode } from "../state/contentRev";
import { newId } from "../utils/ids";

export interface CreateOpts {
  /** a fixed id (a recipe, a test); default `newId(<last segment of the type id>)` */
  id?: string;
  /** born selected (a text note takes the focus) */
  selected?: boolean;
}

type Data = Record<string, unknown>;

/** A type renders on the node shell when its manifest declares BOTH `ui.size` and `ui.header` (N3 routes by this). */
export function rendersOnShell(m: NodeTypeManifest | undefined): boolean {
  return !!m?.ui.size && !!m.ui.header;
}

/** A type whose box is declared (`ui.size`): its nodes' width / height / measured are derived here. */
export function declaresGeometry(m: NodeTypeManifest | undefined): m is NodeTypeManifest & { ui: NodeTypeManifest["ui"] & { size: SizePolicy } } {
  return !!m?.ui.size;
}

const SIDE: Record<PortSide, Position> = { top: Position.Top, left: Position.Left, right: Position.Right };

/** React Flow's handles from the pure port places: in → target, out → source; x / y = the PORT box's top-left; ghosts included (an edge keeps its anchor). */
export function handlesFor(places: readonly PortPlace[]): NodeHandle[] {
  return places.map((p) => ({
    id: p.id,
    type: p.direction === "in" ? "target" : "source",
    position: SIDE[p.side],
    x: p.x,
    y: p.y,
    width: PORT,
    height: PORT,
  }));
}

function sameHandles(a: readonly NodeHandle[] | undefined, b: readonly NodeHandle[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.id !== y.id || x.type !== y.type || x.position !== y.position || x.x !== y.x || x.y !== y.y || x.width !== y.width || x.height !== y.height) return false;
  }
  return true;
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * A node whose type STOPPED declaring its geometry while the canvas was open (its plugin switched off, or
 * re-registered without `ui.size`) still carries the declared `handles` and `measured` mirror. React Flow 12.11
 * re-reads `node.handles` on every change of the node (`parseHandles`), so they would pin its edges to the old
 * shell ports forever; dropping both makes React Flow measure the placeholder / legacy component once. Only
 * this file writes `handles`, and a saved node never has them, so this never touches a loaded node (I20).
 */
function dropShellCache(node: Node): Node {
  const { handles: _h, measured: _m, ...rest } = node;
  return rest as Node;
}

/**
 * Re-derive one node's geometry from its manifest and data. The SAME object
 * comes back when the type declares no `ui.size`, is not registered, or the
 * derived box and handles already match. An `auto` card's height is its
 * content: `content.h` when the shell measured it, else the stored height,
 * clamped into [minH, maxH].
 */
export function withGeometry(node: Node, content?: { h: number; w?: number }): Node {
  const m = getNodeType(node.type);
  if (!declaresGeometry(m)) return node.handles ? dropShellCache(node) : node;
  const data = node.data as Data;
  const auto = resolveSize(m.ui.size, data).mode === "auto";
  // an auto card keeps its committed height (and width, when the rule fits its width) until the shell measures again
  const c = content
    ? auto && content.w === undefined && positive(node.width)
      ? { ...content, w: node.width } // a height-only commit keeps the committed width (the rule clamps it; a fixed-width rule ignores it)
      : content
    : auto && positive(node.height)
      ? { h: node.height, ...(positive(node.width) ? { w: node.width } : {}) }
      : undefined;
  const box = sizeFor(m, data, c);
  if (!box) return node;
  const handles = rendersOnShell(m) ? handlesFor(portLayout(m, data, box)) : undefined;
  const sameBox = node.width === box.w && node.height === box.h && node.measured?.width === box.w && node.measured?.height === box.h;
  if (sameBox && sameHandles(node.handles, handles)) return node;
  const out: Node = { ...node, width: box.w, height: box.h, measured: { width: box.w, height: box.h } };
  if (handles) out.handles = sameHandles(node.handles, handles) ? node.handles : handles;
  else delete out.handles;
  return out;
}

/**
 * Every node of a DECLARED type through `withGeometry`; undeclared and unknown
 * types by identity. The same array comes back when nothing moved (the store
 * then writes nothing).
 */
export function normalizeNodes(nodes: readonly Node[]): Node[] {
  let out: Node[] | null = null;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const g = withGeometry(n);
    if (g !== n) (out ??= nodes.slice())[i] = g;
  }
  return out ?? (nodes as Node[]);
}

/** The node as a document saves it: no derived geometry cache (`measured`, `handles`) and no session state — the one list, TRANSIENT_NODE_KEYS. */
export function stripDerived<N extends Node>(node: N): N {
  return persistedNode(node);
}

/**
 * A new node of a registered type: `data` over the manifest's defaults, the
 * declared geometry, `position` copied. An alias id creates the canonical
 * type. Throws NOT_FOUND for an unregistered type.
 */
export function createNode(type: string, pos: XYPosition, data?: Data, opts: CreateOpts = {}): Node {
  const m = getNodeType(type);
  if (!m) throw new KernelError("NOT_FOUND", `No node type "${type}".`, "Register its manifest before creating nodes of this type.");
  const node: Node = {
    id: opts.id ?? newId(m.id.split(".").pop() ?? m.id),
    type: m.id,
    position: { x: pos.x, y: pos.y },
    data: { ...defaultsFor(m.id), ...(data ?? {}) },
    ...(opts.selected ? { selected: true } : {}),
  };
  return withGeometry(node);
}

/** True when a data patch touches a field the type's size reads (a ready probe's pixel size, an aspect, a kind). */
export function patchTouchesSize(type: string | undefined, patch: Data): boolean {
  const m = getNodeType(type);
  if (!declaresGeometry(m)) return false;
  for (const k of sizeDeps(m)) if (k in patch) return true;
  return false;
}

/** `node` with `patch` merged into its data, re-derived when the patch touches a size field; the data is a NEW object (the patch is the change). */
export function withDataPatch(node: Node, patch: Data): Node {
  const next: Node = { ...node, data: { ...node.data, ...patch } };
  return patchTouchesSize(node.type, patch) ? withGeometry(next) : next;
}

/** Whether `next` (a changed node of a DECLARED type) must be re-derived: new, retyped, its geometry written by someone else, or a size field changed. */
function geometryStale(m: NodeTypeManifest, prev: Node | undefined, next: Node): boolean {
  if (!prev || prev.type !== next.type) return true;
  if (prev.width !== next.width || prev.height !== next.height || prev.measured !== next.measured || prev.handles !== next.handles) return true;
  if (prev.data === next.data) return false;
  const a = prev.data as Data;
  const b = next.data as Data;
  for (const k of sizeDeps(m)) if (a[k] !== b[k]) return true;
  return false;
}

/**
 * After a free-form mutation (`canvasStore.mutate`: paste, generation, plugin
 * commands): re-derive every added or changed node of a declared type whose
 * geometry could have moved. Unchanged nodes cost one identity check; the
 * same `next` array comes back when nothing needed re-deriving.
 */
export function rederiveChanged(prev: readonly Node[], next: readonly Node[]): Node[] {
  let byId: Map<string, Node> | null = null;
  let out: Node[] | null = null;
  for (let i = 0; i < next.length; i++) {
    const n = next[i];
    if (prev[i] === n) continue;
    const m = getNodeType(n.type);
    if (!declaresGeometry(m)) continue;
    byId ??= new Map(prev.map((p) => [p.id, p]));
    const p = byId.get(n.id);
    if (p === n || !geometryStale(m, p, n)) continue;
    const g = withGeometry(n);
    if (g !== n) (out ??= next.slice())[i] = g;
  }
  return out ?? (next as Node[]);
}
