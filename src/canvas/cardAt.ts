/**
 * Which card is under a point of the canvas, answered from the STORE (pure).
 *
 * With culling (rebuild step R) React Flow mounts only the cards in view, so a
 * hit test must never ask the DOM (`elementsFromPoint` sees mounted cards
 * only, and a card's DOM box is not its declared box while it is culled). The
 * declared geometry is the truth: a card's box is its position plus its
 * `measured` / declared size (createNode.ts mirrors the one into the other).
 *
 * The top card wins the way React Flow stacks them: the higher `zIndex`
 * (a selected card is lifted above the rest, `elevateNodesOnSelect`), then the
 * later one in the array.
 */
import type { Node } from "@xyflow/react";

/** React Flow lifts a selected node by 1000 (elevateNodesOnSelect, its default) */
const SELECTED_LIFT = 1000;

const sizeOf = (n: Node): { w: number; h: number } => ({
  w: n.measured?.width ?? n.width ?? 0,
  h: n.measured?.height ?? n.height ?? 0,
});

/** The top card whose box contains the flow-space point `p`, skipping the ids in `skip` (the cards being dragged). */
export function cardAt(nodes: readonly Node[], p: { x: number; y: number }, skip: ReadonlySet<string> = new Set()): Node | undefined {
  let best: Node | undefined;
  let bestZ = -Infinity;
  for (const n of nodes) {
    if (skip.has(n.id) || n.hidden) continue;
    const { w, h } = sizeOf(n);
    if (w <= 0 || h <= 0) continue;
    const { x, y } = n.position;
    if (p.x < x || p.x > x + w || p.y < y || p.y > y + h) continue;
    const z = (n.zIndex ?? 0) + (n.selected ? SELECTED_LIFT : 0);
    if (z >= bestZ) {
      best = n;
      bestZ = z;
    }
  }
  return best;
}
