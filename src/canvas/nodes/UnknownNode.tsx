/**
 * The I20 placeholder (FP1-1, 1.5): what a node renders when its TYPE has no
 * registered manifest — its plugin is disabled or uninstalled. The node's
 * data, position, size and edges are preserved byte for byte (this component
 * only READS); it stays selectable, movable and deletable like any node, and
 * re-enabling the plugin restores the real card on the next table rebuild.
 * A canvas must never crash or lose work because a plugin is missing.
 */
import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { run } from "../../commands/ui";
import { NoteAnchor } from "./noteBits";

export const UnknownNode = memo(function UnknownNode({ type, selected }: NodeProps) {
  return (
    <div className={`unknown-card${selected ? " rf-selected" : ""}`}>
      <div className="unknown-type">{type ?? "(untyped)"}</div>
      <div className="unknown-hint">
        This node&apos;s plugin is not enabled. Its data and connections are preserved.{" "}
        {/* the spec's LINK to Settings → Plugins (a command, per I18) */}
        <button className="unknown-open" onClick={() => void run("view.set", { view: "settings" })}>
          Open Settings → Plugins
        </button>
      </div>
      <NoteAnchor />
      {/* generic handles so a placeholder-ed node's stored edges keep DRAWING
          (review S3: a hidden generator's result edges named sourceHandle "out"
          and vanished without one) — connectable stays governed by the rules,
          which refuse unknown types for NEW connections */}
      <Handle type="source" position={Position.Right} id="out" className="unknown-handle" />
      <Handle type="target" position={Position.Left} id="ref" className="unknown-handle" />
      <Handle type="target" position={Position.Left} id="in" className="unknown-handle" />
      <Handle type="target" position={Position.Left} id="frameFirst" className="unknown-handle" />
      <Handle type="target" position={Position.Left} id="frameLast" className="unknown-handle" />
    </div>
  );
});
