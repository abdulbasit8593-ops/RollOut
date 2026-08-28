/**
 * The text note node: a sticky card whose text attaches to other nodes.
 * Drag from its right-side arrow onto any node — that node then carries the
 * text (live-linked) as extra information, shown as a note badge.
 */
import { useRef } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { StickyNote } from "lucide-react";
import { canvasStore } from "../../state/canvasStore";
import type { TextNodeData } from "../../types";

export function TextNode({ id, data, selected }: NodeProps) {
  const d = data as TextNodeData;
  const ref = useRef<HTMLTextAreaElement>(null);
  const autosize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  };
  return (
    <div className={`text-node ${selected ? "rf-selected" : ""}`}>
      <div className="text-node-head">
        <StickyNote size={11} />
        <span>Note</span>
      </div>
      <textarea
        ref={ref}
        className="text-node-body nodrag"
        placeholder="Write the note…"
        value={d.text}
        rows={2}
        onFocus={autosize}
        onChange={(e) => {
          canvasStore.getState().updateNodeData(id, { text: e.target.value });
          autosize();
        }}
      />
      <Handle type="source" position={Position.Right} id="note-out" className="text-node-handle" />
    </div>
  );
}
