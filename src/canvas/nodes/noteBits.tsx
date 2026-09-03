/**
 * The two halves of the note system every node carries:
 *   NoteAnchor — a subtle top target handle text notes can connect to
 *   NoteBadge  — appears when note edges arrive; hover shows the text, live
 */
import { Handle, Position } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { useCanvas } from "../../state/canvasStore";
import { collectNoteTexts } from "../../plugins/gen-kit/batchOps";

export function NoteAnchor() {
  return <Handle type="target" position={Position.Top} id="note" className="note-anchor" />;
}

const SEP = "\u241E"; // record separator — never appears in note text

export function NoteBadge({ nodeId }: { nodeId: string }) {
  // Select a PRIMITIVE: a fresh array every snapshot would loop React
  // (useSyncExternalStore requires stable/equal snapshots).
  const joined = useCanvas((s) => collectNoteTexts(s.nodes, s.edges, nodeId).join(SEP));
  if (!joined) return null;
  const texts = joined.split(SEP);
  return (
    <span className="note-badge" title={texts.join("\n\n")}>
      <StickyNote size={10} />
      {texts.length > 1 && <em>{texts.length}</em>}
    </span>
  );
}
