/**
 * The one MEASURED size (the node standard, S3 part 2): a node type whose
 * `ui.size` is `auto` (a text label) has a height that follows its content —
 * and a width too, when the rule declares minW / maxW. The shell measures the LIVE body's content (a
 * ResizeObserver on the body's root, one measurement per frame at most) and
 * commits the height here:
 * - through `withGeometry(node, { h })` — createNode's rules clamp it into
 *   [minH, maxH], so the box stays inside the policy;
 * - as a BACKGROUND patch: no undo snapshot (a content change already took
 *   its own), never a command;
 * - never during a gesture: a height measured while a pan, zoom or drag runs
 *   waits until it ends (only the newest height is kept).
 * A still card is never measured — its stored height is the last committed one.
 */
import type { Node } from "@xyflow/react";
import { resolveSize } from "../../kernel/registry/nodeGeometry";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { canvasStore } from "../../state/canvasStore";
import { canvasIndex } from "../../state/canvasIndex";
import { useApp } from "../../state/appStore";
import { isGestureActive } from "../useGestures";
import { withGeometry } from "../createNode";

/** true when this node's size rule (for its data) is `auto` */
export function isAutoSized(type: string | undefined, data: Readonly<Record<string, unknown>>): boolean {
  const m = getNodeType(type);
  return !!m?.ui.size && resolveSize(m.ui.size, data).mode === "auto";
}

/** true when the auto rule also fits its WIDTH to the content (minW / maxW declared — a text label) */
export function isAutoWidth(type: string | undefined, data: Readonly<Record<string, unknown>>): boolean {
  const m = getNodeType(type);
  if (!m?.ui.size) return false;
  const s = resolveSize(m.ui.size, data);
  return s.mode === "auto" && s.minW !== undefined && s.maxW !== undefined;
}

export interface MeasuredSize {
  /** the whole card's content height, canvas px */
  h: number;
  /** the content width — only for a rule that fits its width */
  w?: number;
}

/** The node with its measured size committed (clamped by withGeometry); the SAME node when nothing moves (pure). */
export function withAutoSize(node: Node, size: MeasuredSize): Node {
  if (!Number.isFinite(size.h) || size.h <= 0) return node;
  const w = size.w !== undefined && Number.isFinite(size.w) && size.w > 0 ? Math.ceil(size.w) : undefined;
  return withGeometry(node, { h: Math.ceil(size.h), ...(w !== undefined ? { w } : {}) });
}

/** The node with its auto height committed (the height-only rule); the SAME node when nothing moves (pure). */
export function withAutoHeight(node: Node, contentH: number): Node {
  return withAutoSize(node, { h: contentH });
}

const pending = new Map<string, MeasuredSize>();
let waiting: (() => void) | null = null;

const busy = () => useApp.getState().interacting || isGestureActive();

function flush(): void {
  if (busy()) return;
  const sizes = [...pending];
  pending.clear();
  const idx = canvasIndex.current();
  const next = new Map<string, Node>();
  for (const [id, size] of sizes) {
    const n = idx.nodeById.get(id);
    if (!n) continue;
    const g = withAutoSize(n, size);
    if (g !== n) next.set(id, g);
  }
  if (next.size === 0) return;
  canvasStore.getState().mutate((d) => ({ nodes: d.nodes.map((x) => next.get(x.id) ?? x), edges: d.edges }), { snapshot: false });
}

/** Commit a live auto card's measured size (the whole card's height, canvas px; the width when its rule fits it) — deferred while a gesture runs. */
export function commitAutoSize(id: string, size: MeasuredSize): void {
  pending.set(id, size);
  schedule();
}

/** Commit a live auto card's measured content height (the height-only rule). */
export function commitAutoHeight(id: string, contentH: number): void {
  commitAutoSize(id, { h: contentH });
}

/** flush now, else wait for the gesture to end — and wait again if one is still running then (a height is never dropped) */
function schedule(): void {
  if (!busy()) {
    flush();
    return;
  }
  if (waiting) return;
  const off = useApp.subscribe((s) => {
    if (s.interacting) return;
    off();
    waiting = null;
    if (pending.size > 0) schedule();
  });
  waiting = off;
}
