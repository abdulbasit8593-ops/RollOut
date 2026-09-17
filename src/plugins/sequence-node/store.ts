/**
 * The plugin's session state: which sequence card is CURRENT (the one
 * "Add to the current sequence" appends to, the one the strip under the
 * canvas shows). Pure helpers over the canvas nodes and the Studio's
 * documents live here too (tested headless).
 */
import { create } from "zustand";
import type { TimelineDoc } from "../studio/timeline/model";

interface SeqState {
  /** the current sequence card's node id (null = none chosen yet) */
  currentId: string | null;
  setCurrent: (id: string | null) => void;
}

export const useSequenceNodes = create<SeqState>((set) => ({
  currentId: null,
  setCurrent: (currentId) => set({ currentId }),
}));

export interface SeqNodeLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

/** a sequence card's document id (duck-typed on `data.sequenceId`, so the Studio never names this plugin) */
export const sequenceIdOfNode = (n: SeqNodeLike | undefined | null): string | null => (n && typeof n.data.sequenceId === "string" ? n.data.sequenceId : null);

/** the document a sequence card stands for */
export function docOfNode(n: SeqNodeLike | undefined | null, docs: readonly TimelineDoc[]): TimelineDoc | undefined {
  const id = sequenceIdOfNode(n);
  return id ? docs.find((d) => d.id === id) : undefined;
}

/** "Sequence 01", "Sequence 02" … — the first number no card of this canvas carries */
export function nextSequenceNodeName(names: readonly string[]): string {
  const taken = new Set(names.map((n) => n.trim().toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const name = `Sequence ${String(i).padStart(2, "0")}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return `Sequence ${Date.now()}`;
}

/** the current sequence card among the nodes (the remembered one when it still exists, else the only one, else null) */
export function currentSequenceNode(nodes: readonly SeqNodeLike[], currentId: string | null, nodeType: string): SeqNodeLike | null {
  const cards = nodes.filter((n) => n.type === nodeType);
  if (currentId) {
    const hit = cards.find((n) => n.id === currentId);
    if (hit) return hit;
  }
  return cards.length === 1 ? cards[0] : null;
}
