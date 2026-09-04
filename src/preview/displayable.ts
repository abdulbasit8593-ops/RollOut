/**
 * "Can this node be shown as media?" — used by the canvas double-click path
 * (`media.fullscreen` since FP1-2), the fullscreen sibling ring and context
 * menus. Since FP1-2 the answer comes from the MANIFEST: the node carries
 * media when a non-system out port resolves to image/video (`mediaTypeOf`),
 * and it is showable when its `status` is "ready" (a node kind that has no
 * status is showable as soon as it has media) — so a plugin's media node type
 * is treated like the built-in ones, with no type literal. The panel-facing
 * hook that used to live here (useDisplayable / spatialOrder) went with the
 * retired right panel and player modal in Phase 0.
 */
import type { Node } from "@xyflow/react";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";

/** Is this node something a viewer can show? */
export function isDisplayable(node: Pick<Node, "id" | "type" | "data">): boolean {
  const data = (node.data ?? {}) as Record<string, unknown>;
  if (mediaTypeOf({ id: node.id, type: node.type, data }) === null) return false;
  const status = data.status;
  return status === undefined ? true : status === "ready";
}
