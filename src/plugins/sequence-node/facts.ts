/**
 * The sequence cards' PLUGIN FACTS (the node standard S8): ONE subscription
 * to the Studio's documents and one to the current card serve every sequence
 * card on the canvas. The graph index runs the provider's `get` for each
 * `seq.sequence` node on a structure change, and again for exactly the cards
 * the subscriptions name — a document that changed, the card that became (or
 * stopped being) current. It compares the answers structurally, so only a
 * card whose summary moved re-renders. The Studio's transport (the playhead,
 * written every frame while it plays) is in the same store, so the document
 * subscription compares `docs` by identity and ignores everything else.
 *
 * The same document subscription keeps the card's name the sequence's name:
 * when a sequence is renamed (the tab under the canvas, the Studio's tabs,
 * `studio.renameSequence`, an undo there), its card's `data.name` follows as a
 * background patch (no snapshot) — the header's title is `displayName(node)`,
 * which reads `data.name` (the old card read the document's name itself).
 * Every changed document is checked, not only a renamed one (a project's
 * documents arriving on a project switch are all "changed"), and every canvas
 * open checks its cards once (`catchUpCardNames` — the Studio re-reads its
 * documents only when the project changes, C7), so a card saved with an older
 * name (renamed while a different canvas was open, or before the card read
 * `data.name`) catches up.
 *
 * `armSeqFacts()` returns the disposer (activate() returns it on deactivate).
 */
import { registerNodeFacts, canvasIndex } from "../../state/canvasIndex";
import { canvasStore } from "../../state/canvasStore";
import { useTimeline } from "../studio/timeline/store";
import type { TimelineDoc } from "../studio/timeline/model";
import { NODE_SEQUENCE } from "./manifest";
import { docOfNode, sequenceIdOfNode, useSequenceNodes } from "./store";
import { SEQ_FACTS, seqSummary } from "./summary";

/** the ids of the documents that were added, removed or replaced between two lists (pure) */
export function changedDocIds(prev: readonly TimelineDoc[], next: readonly TimelineDoc[]): Set<string> {
  const before = new Map(prev.map((d) => [d.id, d]));
  const out = new Set<string>();
  for (const d of next) {
    if (before.get(d.id) !== d) out.add(d.id);
    before.delete(d.id);
  }
  for (const id of before.keys()) out.add(id);
  return out;
}

/**
 * The cards whose name is not their document's (card id → the document's name) (pure). A document with a blank
 * name, or none, leaves its card alone.
 */
export function staleCardNames(cards: readonly { id: string; name: unknown; sequenceId: string }[], docs: readonly TimelineDoc[]): Map<string, string> {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const out = new Map<string, string>();
  for (const c of cards) {
    const name = byId.get(c.sequenceId)?.name;
    if (name && name.trim() && c.name !== name) out.set(c.id, name);
  }
  return out;
}

/** the sequence cards of the open canvas naming one of these documents */
function cardsOf(docIds: ReadonlySet<string>): { id: string; name: unknown; sequenceId: string }[] {
  const out: { id: string; name: unknown; sequenceId: string }[] = [];
  if (docIds.size === 0) return out;
  for (const n of canvasIndex.current().nodes) {
    if (n.type !== NODE_SEQUENCE) continue;
    const seqId = sequenceIdOfNode({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
    if (seqId && docIds.has(seqId)) out.push({ id: n.id, name: (n.data as { name?: unknown }).name, sequenceId: seqId });
  }
  return out;
}

/** the sequence cards of the open canvas whose saved name is not their document's take its name (a canvas open); returns how many */
export function catchUpCardNames(): number {
  const docs = useTimeline.getState().docs;
  const stale = staleCardNames(cardsOf(new Set(docs.map((d) => d.id))), docs);
  const cs = canvasStore.getState();
  for (const [id, name] of stale) cs.updateNodeData(id, { name });
  return stale.size;
}

/** Arm the summary facts on `seq.sequence` cards and the name mirror; returns the disposer. */
export function armSeqFacts(): () => void {
  const offFacts = registerNodeFacts({
    id: SEQ_FACTS,
    types: [NODE_SEQUENCE],
    subscribe: (cb) => {
      const offDocs = useTimeline.subscribe((s, prev) => {
        if (s.docs === prev.docs) return; // a transport / view / selection write: no card changed
        const ids = cardsOf(changedDocIds(prev.docs, s.docs)).map((c) => c.id);
        if (ids.length) cb(ids);
      });
      const offCurrent = useSequenceNodes.subscribe((s, prev) => {
        if (s.currentId === prev.currentId) return;
        cb([prev.currentId, s.currentId].filter((x): x is string => !!x));
      });
      return () => {
        offDocs();
        offCurrent();
      };
    },
    get: (node) => seqSummary(docOfNode(node, useTimeline.getState().docs), useSequenceNodes.getState().currentId === node.id),
  });
  // a card takes its sequence's name whenever that document changes — a rename, a project's documents arriving
  // (a canvas open catches up through catchUpCardNames) — as a background patch: a rename's own history step is the Studio's
  const offNames = useTimeline.subscribe((s, prev) => {
    if (s.docs === prev.docs) return;
    const stale = staleCardNames(cardsOf(changedDocIds(prev.docs, s.docs)), s.docs);
    if (stale.size === 0) return;
    const cs = canvasStore.getState();
    for (const [id, name] of stale) cs.updateNodeData(id, { name });
  });
  return () => {
    offNames();
    offFacts();
  };
}
