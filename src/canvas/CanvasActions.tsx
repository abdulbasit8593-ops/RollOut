/**
 * Floating actions at the top-center of the canvas. One button for now:
 * Rearrange — re-runs the self-managing layout for the current selection,
 * or for the whole canvas when nothing is selected.
 */
import { LayoutGrid } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { rearrange } from "../gen/genFeature";

export function CanvasActions() {
  const toast = useApp((s) => s.toast);

  const onRearrange = () => {
    const all = canvasStore.getState().nodes;
    const selected = all.filter((n) => n.selected).map((n) => n.id);
    rearrange(selected.length > 0 ? selected : all.map((n) => n.id));
    toast(selected.length > 0 ? "Selection rearranged" : "Canvas rearranged");
  };

  return (
    <div className="canvas-actions">
      <button
        className="panel-btn"
        title="Auto-arrange generators, references and results (selection first, otherwise everything)"
        onClick={onRearrange}
      >
        <LayoutGrid size={13} /> Rearrange
      </button>
    </div>
  );
}
