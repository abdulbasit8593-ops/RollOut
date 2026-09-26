/**
 * 2026-09-17: the zoom pill at the canvas's bottom-right — out · the percentage
 * (click = 100 %) · in · fit; every button a view.* command (I18). A child of
 * <ReactFlow> (it reads the viewport), memoised so a canvas render never
 * re-renders it; only a zoom change does.
 */
import { memo } from "react";
import { useViewport } from "@xyflow/react";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { CornersOutIcon } from "@phosphor-icons/react/dist/csr/CornersOut";
import { run } from "../commands/ui";

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const zoomOut = () => void run("view.zoomOut", {});
const zoomTo100 = () => void run("view.zoomTo", { zoom: 1 });
const zoomIn = () => void run("view.zoomIn", {});
const fitAll = () => void run("view.fitAll", {});

export const ZoomControls = memo(function ZoomControls() {
  const { zoom } = useViewport();
  return (
    <div className="zoom-ctl nodrag nopan" onPointerDown={stop} onWheel={stop}>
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
