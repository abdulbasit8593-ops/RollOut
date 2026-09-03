/**
 * Documents completeness (Phase 5, P5.4.2/G10): which script lines and
 * b-roll marks are "done". Pure functions over the live canvas nodes, so
 * `LinesNav` reads an index instead of folding every node on every store
 * emission — the index is recomputed only when the canvas `rev` moves.
 *
 * Inputs are node DATA, not status: a line/mark is done when a result card of
 * the generator STAMPED with it (`lineId` / `markId`) is `picked`; a mark is
 * also done when the document itself assigned a clip (`mark.clip`). Pick and
 * like are `updateNodeData` patches that never change `status` — which is why
 * `node.statusChanged` is the wrong signal here. Live-canvas-only by design
 * (cross-canvas would need a project-wide scan; logged in chapter 17).
 */
export interface NodeLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

export interface StampStatus {
  done: boolean;
  liked: boolean;
}

export type CompletenessIndex = Map<string, StampStatus>;

const STAMPED_GENERATORS = new Set(["flow.videoGen", "flow.imageGen"]);

/** stamp (lineId or markId) → { done, liked } from the results of the stamped generators. */
export function completenessIndex(nodes: readonly NodeLike[]): CompletenessIndex {
  const stampByGen = new Map<string, string>();
  for (const n of nodes) {
    if (!n.type || !STAMPED_GENERATORS.has(n.type)) continue;
    const d = n.data as { lineId?: string; markId?: string };
    const stamp = d.lineId ?? d.markId;
    if (stamp) stampByGen.set(n.id, stamp);
  }
  const index: CompletenessIndex = new Map();
  for (const n of nodes) {
    const d = n.data as { genId?: string; picked?: boolean; liked?: boolean };
    if (!d.genId) continue;
    const stamp = stampByGen.get(d.genId);
    if (!stamp) continue;
    const cur = index.get(stamp) ?? { done: false, liked: false };
    index.set(stamp, { done: cur.done || !!d.picked, liked: cur.liked || !!d.liked });
  }
  return index;
}

/** A b-roll mark is complete when the document assigned it a clip OR a take was picked. */
export function markComplete(index: CompletenessIndex, markId: string, hasClip: boolean): boolean {
  return hasClip || (index.get(markId)?.done ?? false);
}

export const INDEX_SEP = "␞";

/** A stable string of the index — selectors return it so React re-renders only when the facts change. */
export function serializeIndex(index: CompletenessIndex): string {
  return [...index.entries()].map(([k, v]) => `${k}:${v.done ? 1 : 0}${v.liked ? 1 : 0}`).join(INDEX_SEP);
}

export function parseIndex(joined: string): CompletenessIndex {
  const map: CompletenessIndex = new Map();
  if (!joined) return map;
  for (const part of joined.split(INDEX_SEP)) {
    const flags = part.slice(-2);
    map.set(part.slice(0, -3), { done: flags[0] === "1", liked: flags[1] === "1" });
  }
  return map;
}

/**
 * Memo for the live-canvas selector, keyed on the NODES ARRAY IDENTITY: the store replaces the array on
 * every mutation and `loadDoc` hands over a new one, so one canvas revision folds once and a canvas
 * switch never serves the previous canvas's dots (a `rev` key would — `loadDoc` resets rev to 0).
 */
let last: { nodes: readonly NodeLike[]; joined: string } | null = null;
export function completenessOf(nodes: readonly NodeLike[]): string {
  if (!last || last.nodes !== nodes) last = { nodes, joined: serializeIndex(completenessIndex(nodes)) };
  return last.joined;
}
