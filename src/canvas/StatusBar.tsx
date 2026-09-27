/**
 * Tiny corner readout: node count, selection count, and the live runs chip
 * ("N running · M queued", from the kernel run registry — re-counted on the
 * run lifecycle events only). The chip's ring is the one sanctioned animated
 * status element beside the Processes tab (R7): it sits in the canvas
 * chrome, outside `.react-flow`'s transformed layer, and exists only while a
 * run is live.
 */
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { CursorIcon } from "@phosphor-icons/react/dist/csr/Cursor";
import { GraphIcon } from "@phosphor-icons/react/dist/csr/Graph";
import { useCanvasKey } from "../state/useCanvasIndex";
import { useRunCounts } from "./status/runCounts";

/** the chip's words: "2 running · 1 queued", "1 queued", "" when nothing is live */
export function runChipText(c: { running: number; queued: number }): string {
  const parts: string[] = [];
  if (c.running > 0) parts.push(`${c.running} running`);
  if (c.queued > 0) parts.push(`${c.queued} queued`);
  return parts.join(" · ");
}

export function StatusBar() {
  const nodeCount = useCanvasKey("nodeCount");
  const selectedCount = useCanvasKey("selectedCount");
  const runs = useRunCounts();
  const chip = runChipText(runs);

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
      {chip && (
        <span className="busy status-item status-runs" title="Live runs — the Processes tab lists them">
          <CircleNotchIcon size={12} className={runs.running > 0 ? "ico-spin" : undefined} /> {chip}
        </span>
      )}
    </div>
  );
}
