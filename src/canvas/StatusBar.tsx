/** Tiny corner readout: node count, selection count, ingest queue depth. */
import { useApp } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";

export function StatusBar() {
  const nodeCount = useCanvas((s) => s.nodes.length);
  const selectedCount = useCanvas((s) => s.nodes.reduce((n, node) => n + (node.selected ? 1 : 0), 0));
  const pending = useApp((s) => s.queuePending);

  return (
    <div className="statusbar">
      <span>{nodeCount} nodes</span>
      {selectedCount > 0 && <span>{selectedCount} selected</span>}
      {pending > 0 && <span className="busy">processing {pending}…</span>}
    </div>
  );
}
