/**
 * The two halves of the note system every node carries:
 *   NoteAnchor — a subtle top target handle text notes can connect to
 *   NoteBadge  — appears when note edges arrive; hover shows the text, live
 *
 * The badge reads the graph index's `facts.notes` (rebuild step C2a): the
 * texts are collected once per structure change for every card, so a card
 * re-renders only when ITS notes changed (typing in a note re-renders the
 * note and the cards it points at, nothing else).
 */
import { Handle, Position } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { useNodeFacts } from "../../state/useCanvasIndex";

export function NoteAnchor() {
  return <Handle type="target" position={Position.Top} id="note" className="note-anchor" />;
}

export function NoteBadge({ nodeId }: { nodeId: string }) {
  const texts = useNodeFacts(nodeId).notes;
  if (texts.length === 0) return null;
  return (
    <span className="note-badge" title={texts.join("\n\n")}>
      <StickyNote size={10} />
      {texts.length > 1 && <em>{texts.length}</em>}
    </span>
  );
}
