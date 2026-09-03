/**
 * The I20 placeholder (FP1-1, 1.5): what a node renders when its TYPE has no
 * registered manifest — its plugin is disabled or uninstalled. The node's
 * data, position, size and edges are preserved byte for byte (this component
 * only READS); it stays selectable, movable and deletable like any node, and
 * re-enabling the plugin restores the real card on the next table rebuild.
 * A canvas must never crash or lose work because a plugin is missing.
 */
import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import { NoteAnchor } from "./noteBits";

export const UnknownNode = memo(function UnknownNode({ type, selected }: NodeProps) {
  return (
    <div className={`unknown-card${selected ? " rf-selected" : ""}`}>
      <div className="unknown-type">{type ?? "(untyped)"}</div>
      <div className="unknown-hint">This node&apos;s plugin is not enabled — enable it in Settings → Plugins. Its data and connections are preserved.</div>
      <NoteAnchor />
    </div>
  );
});
