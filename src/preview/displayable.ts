/**
 * "Can this node be shown as media?" — used by the canvas double-click path
 * (`media.fullscreen` since FP1-2), the fullscreen sibling ring and context
 * menus. The panel-facing hook that used to live here (useDisplayable /
 * spatialOrder) went with the retired right panel and player modal in Phase 0.
 */
import type { Node } from "@xyflow/react";
import type { AssetNodeData, GenImageData, GenVideoData } from "../types";

/** Is this node something a viewer can show? */
export function isDisplayable(node: Node): boolean {
  if (node.type === "asset") return (node.data as AssetNodeData).status === "ready";
  if (node.type === "genImage") return (node.data as GenImageData).status === "ready";
  if (node.type === "genVideo") return (node.data as GenVideoData).status === "ready";
  return false;
}
