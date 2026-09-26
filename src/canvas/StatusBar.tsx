/** Tiny corner readout: node count, selection count, ingest queue depth. */
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { CursorIcon } from "@phosphor-icons/react/dist/csr/Cursor";
import { GraphIcon } from "@phosphor-icons/react/dist/csr/Graph";
import { useApp } from "../state/appStore";
import { useCanvasKey } from "../state/useCanvasIndex";

export function StatusBar() {
  const nodeCount = useCanvasKey("nodeCount");
  const selectedCount = useCanvasKey("selectedCount");
  const pending = useApp((s) => s.queuePending);

  return (
    <div className="statusbar">
      <span className="status-item">
        <GraphIcon size={12} /> {nodeCount} nodes
      </span>
      {selectedCount > 0 && (
        <span className="status-item">
          <CursorIcon size={12} weight="fill" /> {selectedCount} selected
        </span>
      )}
      {pending > 0 && (
        <span className="busy status-item">
          <CircleNotchIcon size={12} className="ico-spin" /> processing {pending}…
        </span>
      )}
    </div>
  );
}
