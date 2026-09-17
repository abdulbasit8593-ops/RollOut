/**
 * The Inspector's preview for a sequence card (2026-09-17): the Studio's
 * own player (the compositor + its transport) over the card's document — so
 * the Inspector IS the video player for sequences, as it is for videos.
 */
import { Preview } from "../studio/timeline/Preview";
import { useTimeline } from "../studio/timeline/store";
import { useCanvas } from "../../state/canvasStore";
import { sequenceIdOfNode } from "./store";

export function SequencePreview({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const seqId = sequenceIdOfNode(node ? { id: node.id, type: node.type, data: node.data as Record<string, unknown> } : null);
  const doc = useTimeline((s) => s.docs.find((d) => d.id === seqId));
  if (!doc) return <div className="insp-empty">This sequence card has no timeline any more.</div>;
  return (
    <div className="seq-preview">
      <Preview doc={doc} />
    </div>
  );
}
