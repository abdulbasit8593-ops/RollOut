/**
 * Where Left/Right go in the node fullscreen (FP1-2, spec 2.4): through the
 * sibling result cards of the same batch (by seq), else through every
 * displayable node in canvas order (the Navigator's order arrives in FP1-4).
 * Pure — the overlay and the tests share it.
 */
import type { Node } from "@xyflow/react";
import { isDisplayable } from "../preview/displayable";

/** The ring the arrow keys walk for this node, in order (the node itself included). */
export function fullscreenRing(nodes: readonly Node[], nodeId: string): string[] {
  const me = nodes.find((n) => n.id === nodeId);
  if (!me) return [];
  const d = me.data as { genId?: string; batchId?: string };
  if (typeof d.genId === "string" && typeof d.batchId === "string") {
    const batch = nodes
      .filter((n) => isDisplayable(n) && (n.data as { genId?: string; batchId?: string }).genId === d.genId && (n.data as { batchId?: string }).batchId === d.batchId)
      .sort((a, b) => ((a.data as { seq?: number }).seq ?? 0) - ((b.data as { seq?: number }).seq ?? 0));
    if (batch.length > 1) return batch.map((n) => n.id);
  }
  return nodes.filter((n) => isDisplayable(n)).map((n) => n.id);
}

/** The next (dir 1) or previous (dir -1) node in the ring, wrapping; null when alone. */
export function stepFullscreen(nodes: readonly Node[], nodeId: string, dir: 1 | -1): string | null {
  const ring = fullscreenRing(nodes, nodeId);
  const i = ring.indexOf(nodeId);
  if (i < 0 || ring.length < 2) return null;
  return ring[(i + dir + ring.length) % ring.length];
}
