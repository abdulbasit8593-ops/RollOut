/**
 * The zoom pill at the canvas's bottom-right: the cursor tools (CursorTools:
 * select · hand · zoom) · out · the percentage (click = 100 %) · in · fit;
 * every button a command (I18). It is canvas CHROME, a child of
 * `.canvas-stage-main` beside the dock (not of <ReactFlow>; the app's
 * ReactFlowProvider gives it the viewport), and nothing hides it — the strip
 * under the canvas hides only the dock's node buttons. It reads the zoom
 * alone (one number), so a pan never re-renders it; only a zoom change does.
 */
import { memo } from "react";
import { useStore, type ReactFlowState } from "@xyflow/react";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { CornersOutIcon } from "@phosphor-icons/react/dist/csr/CornersOut";
import { run } from "../commands/ui";
import { CursorTools } from "./CursorTools";

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const zoomOut = () => void run("view.zoomOut", {});
const zoomTo100 = () => void run("view.zoomTo", { zoom: 1 });
const zoomIn = () => void run("view.zoomIn", {});
const fitAll = () => void run("view.fitAll", {});
const zoomOf = (s: ReactFlowState) => s.transform[2];

export const ZoomControls = memo(function ZoomControls() {
  const zoom = useStore(zoomOf);
  return (
    <div className="zoom-ctl" onPointerDown={stop} onWheel={stop}>
      <CursorTools />
      <span className="zoom-ctl-sep" />
      <button className="zoom-ctl-btn" title="Zoom out (Ctrl+−)" onClick={zoomOut}>
        <MinusIcon size={13} weight="bold" />
      </button>
      <button className="zoom-ctl-pct" title="Zoom level — click for 100 %" onClick={zoomTo100}>
        {Math.round(zoom * 100)}%
      </button>
      <button className="zoom-ctl-btn" title="Zoom in (Ctrl+=)" onClick={zoomIn}>
        <PlusIcon size={13} weight="bold" />
      </button>
      <span className="zoom-ctl-sep" />
      <button className="zoom-ctl-btn" title="Fit everything in view (Shift+1)" onClick={fitAll}>
        <CornersOutIcon size={13} weight="bold" />
      </button>
    </div>
  );
});
