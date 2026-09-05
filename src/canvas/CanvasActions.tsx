/**
 * Floating actions at the top-center of the canvas. One button for now:
 * Rearrange — re-runs the self-managing layout for the current selection,
 * or for the whole canvas when nothing is selected (gen.rearrange applies
 * that rule; the toast only needs to know which case it was).
 */
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { run } from "../commands/ui";

export function CanvasActions() {
  const toast = useApp((s) => s.toast);

  const onRearrange = () => {
    const hasSelection = canvasStore.getState().nodes.some((n) => n.selected);
    void run("gen.rearrange").then((r) => {
      if (r.ok) toast(hasSelection ? "Selection rearranged" : "Canvas rearranged");
    });
  };

  return (
    <div className="canvas-actions">
      <button
        className="panel-btn ico-btn"
        title="Auto-arrange generators, references and results (selection first, otherwise everything)"
        onClick={onRearrange}
      >
        <SquaresFourIcon size={13} /> Rearrange
      </button>
    </div>
  );
}
