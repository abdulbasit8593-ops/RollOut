/**
 * When a card sits in a collapsed pile, the topmost card wears the count
 * badge. This hook answers "am I in a pile, how big is it, am I on top?"
 * for both generated images (piled by batch) and reference images (piled
 * by the generator they feed).
 *
 * The answer is the graph index's `facts.stack` (src/state/canvasIndex.ts,
 * rebuild step C2a): computed once per structure change for every card, read
 * here by id — the card re-renders only when ITS pile changed.
 */
import { useNodeFacts } from "../state/useCanvasIndex";
import type { StackInfo } from "../state/canvasIndex";

export type { StackInfo } from "../state/canvasIndex";

export function useStackInfo(nodeId: string): StackInfo | null {
  return useNodeFacts(nodeId).stack;
}
