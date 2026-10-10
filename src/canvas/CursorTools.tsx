/**
 * The cursor TOOLS — Select (V), Hand (H, or hold Space over the canvas),
 * Figma's zoom tool (Z) and the text tool (T) — as the left group of the zoom pill (ZoomControls,
 * bottom-right of the canvas). They are canvas chrome: nothing hides them,
 * not the strip under the canvas (the body class `has-canvas-timeline` hides
 * only the dock's node buttons). Every button dispatches `tool.set` (I18);
 * the lit one is the tool in use (filled icon), read as one primitive.
 */
import { memo } from "react";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";
import { resolveIcon } from "../sidebar/icons";

const SelectIcon = resolveIcon("MousePointer2");
const HandIcon = resolveIcon("Hand");
const ZoomIcon = resolveIcon("MagnifyingGlassPlus");
const TextIcon = resolveIcon("TextT");

const toSelect = () => void run("tool.set", { tool: "select" });
const toHand = () => void run("tool.set", { tool: "hand" });
const toZoom = () => void run("tool.set", { tool: "zoom" });
const toText = () => void run("tool.set", { tool: "text" });

export const CursorTools = memo(function CursorTools() {
  const tool = useApp((s) => s.tool);
  const cls = (on: boolean) => (on ? "zoom-ctl-btn on" : "zoom-ctl-btn");
  return (
    <div className="cursor-tools" role="group" aria-label="Cursor tools">
      <button className={cls(tool === "select")} title="Select (V)" aria-pressed={tool === "select"} onClick={toSelect}>
        <SelectIcon size={14} weight={tool === "select" ? "fill" : "regular"} />
      </button>
      <button className={cls(tool === "hand")} title="Hand — pan the canvas (H, or hold Space)" aria-pressed={tool === "hand"} onClick={toHand}>
        <HandIcon size={14} weight={tool === "hand" ? "fill" : "regular"} />
      </button>
      <button className={cls(tool === "zoom")} title="Zoom tool — click zooms in, Alt + click out, drag a box to zoom to it (Z)" aria-pressed={tool === "zoom"} onClick={toZoom}>
        <ZoomIcon size={14} weight={tool === "zoom" ? "fill" : "regular"} />
      </button>
      <button className={cls(tool === "text")} title="Text — click to place a label (T); double-click the empty canvas does too" aria-pressed={tool === "text"} onClick={toText}>
        <TextIcon size={14} weight={tool === "text" ? "fill" : "regular"} />
      </button>
    </div>
  );
});
