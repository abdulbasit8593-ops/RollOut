/**
 * When a card sits in a collapsed pile, the topmost card wears the count
 * badge. This hook answers "am I in a pile, how big is it, am I on top?"
 * for both generated images (piled by batch) and reference images (piled
 * by the generator they feed).
 */
import { useShallow } from "zustand/react/shallow";
import { useCanvas } from "../state/canvasStore";
import type { FlowEdgeData, GenImageData } from "../types";

export interface StackInfo {
  count: number;
  isTop: boolean;
}

export function useStackInfo(nodeId: string): StackInfo | null {
  // useShallow: this selector returns a fresh object (or null) every call;
  // shallow-compare its fields so unchanged piles don't loop the render.
  return useCanvas(
    useShallow((s) => {
    const node = s.nodes.find((n) => n.id === nodeId);
    if (!node || !(node.data as { stacked?: boolean }).stacked) return null;

    let siblings;
    if (node.type === "genImage") {
      const d = node.data as GenImageData;
      siblings = s.nodes.filter(
        (n) =>
          n.type === "genImage" &&
          (n.data as GenImageData).batchId === d.batchId &&
          (n.data as GenImageData).stacked,
      );
    } else {
      // reference pile: siblings share a ref edge into the same generator
      const myRef = s.edges.find(
        (e) => e.source === nodeId && (e.data as FlowEdgeData | undefined)?.kind === "ref",
      );
      if (!myRef) return null;
      const sibIds = s.edges
        .filter((e) => e.target === myRef.target && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      siblings = s.nodes.filter((n) => sibIds.includes(n.id) && (n.data as { stacked?: boolean }).stacked);
    }
    if (siblings.length < 2) return null;
      const topZ = Math.max(...siblings.map((n) => n.zIndex ?? 0));
      return { count: siblings.length, isTop: (node.zIndex ?? 0) === topZ };
    }),
  );
}
