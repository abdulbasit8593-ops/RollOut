/**
 * "Can this node be shown as media?" — used by the canvas double-click path
 * (`media.fullscreen` since FP1-2), the fullscreen sibling ring and context
 * menus. The answer comes from the MANIFEST: the node carries media when a
 * non-system out port resolves to image / video / audio (`mediaTypeOf`), and
 * it is showable when its media is ready — `isMediaReady` (a handle, metadata
 * read, not broken; never a status word, the node status standard R5) — or a
 * plugin registered its own preview for it (`previewFor`, the sequence
 * card's player). So a plugin's media node type is treated like the built-in
 * ones, with no type literal. A sequence card answers false (its out port
 * carries a "sequence", not media; pinned in tests/sequenceNode.test.ts).
 */
import type { Node } from "@xyflow/react";
import { mediaTypeOf, previewFor } from "../kernel/registry/inspectorSections";
import { isMediaReady } from "../kernel/media/pool";

/** Is this node something a viewer can show? */
export function isDisplayable(node: Pick<Node, "id" | "type" | "data">): boolean {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const like = { id: node.id, type: node.type, data };
  if (mediaTypeOf(like) === null) return false;
  return isMediaReady(like) || previewFor(like) !== null;
}
