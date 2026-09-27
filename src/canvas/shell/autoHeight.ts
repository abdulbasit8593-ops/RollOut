/**
 * The one MEASURED size (the node standard, S3 part 2): a node type whose
 * `ui.size` is `auto` (the text note) has a fixed width and a height that
 * follows its content. The shell measures the LIVE body's content (a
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

/** The node with its auto height committed (clamped by withGeometry); the SAME node when nothing moves (pure). */
export function withAutoHeight(node: Node, contentH: number): Node {
  if (!Number.isFinite(contentH) || contentH <= 0) return node;
  return withGeometry(node, { h: Math.ceil(contentH) });
}

const pending = new Map<string, number>();
let waiting: (() => void) | null = null;

const busy = () => useApp.getState().interacting || isGestureActive();

function flush(): void {
  if (busy()) return;
  const heights = [...pending];
  pending.clear();
  const idx = canvasIndex.current();
  const next = new Map<string, Node>();
  for (const [id, h] of heights) {
    const n = idx.nodeById.get(id);
    if (!n) continue;
    const g = withAutoHeight(n, h);
    if (g !== n) next.set(id, g);
  }
  if (next.size === 0) return;
  canvasStore.getState().mutate((d) => ({ nodes: d.nodes.map((x) => next.get(x.id) ?? x), edges: d.edges }), { snapshot: false });
}

/** Commit a live auto card's measured content height (whole card, canvas px) — deferred while a gesture runs. */
export function commitAutoHeight(id: string, contentH: number): void {
  pending.set(id, contentH);
  schedule();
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
