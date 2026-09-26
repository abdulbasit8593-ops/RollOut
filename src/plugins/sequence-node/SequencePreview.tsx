/**
 * The Inspector's preview for a sequence card (2026-09-17): the Studio's
 * own player (the compositor + its transport) over the card's document — so
 * the Inspector IS the video player for sequences, as it is for videos.
 */
import { Preview } from "../studio/timeline/Preview";
import { useTimeline } from "../studio/timeline/store";
import { useNodeContent } from "../../state/useCanvasIndex";
import { useApp } from "../../state/appStore";
import { sequenceIdOfNode } from "./store";

export function SequencePreview({ nodeId }: { nodeId: string }) {
  const node = useNodeContent(nodeId); // type + data only: a drag frame never re-renders the player
  const seqId = sequenceIdOfNode(node ?? null);
  const doc = useTimeline((s) => s.docs.find((d) => d.id === seqId));
  const onCanvas = useApp((s) => s.view === "canvas");
  const isActive = useTimeline((s) => s.activeId === doc?.id);
  if (!doc) return <div className="insp-empty">This sequence card has no timeline any more.</div>;
  // the card's player drives the transport only on the canvas and only for the ACTIVE document (the Studio's player never plays under it)
  return (
    <div className="seq-preview">
      <Preview doc={doc} active={onCanvas && isActive} />
    </div>
  );
}
