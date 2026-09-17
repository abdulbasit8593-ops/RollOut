/**
 * Library → canvas. The one place a Library item becomes a canvas node:
 * "Add to canvas" (an asset born ready that remembers its twin in
 * data.libraryItemId) and the editor's screenshot placement. Moved verbatim
 * from ToolsRail.tsx / LibraryView.tsx (:655-696) in Phase 2 so commands can
 * call them by id.
 */
import { canvasStore, cascadeFrom } from "../../state/canvasStore";
import { useLibrary } from "./libraryStore";
import { absolutePath } from "./libraryCore";
import type { LibraryItem } from "./types";
import type { FrameSpec } from "../../canvas/frameAssign";
import { newId } from "../../utils/ids";
import { getRf } from "../../canvas/rfInstance";

/** A Library item as a FrameSpec: the absolute path is found by walking its locations against the roots. */
export function specOfItem(item: LibraryItem): FrameSpec {
  return {
    name: item.name,
    path: (() => {
      const roots = useLibrary.getState().roots;
      for (const loc of item.locations) {
        const root = roots.find((r) => r.id === loc.rootId);
        if (root) return absolutePath(root, loc.relPath);
      }
      return "";
    })(),
    blobKey: item.mediaBlobKey,
    posterKey: item.posterKey,
    width: item.width,
    height: item.height,
  };
}

/** Drop a Library item onto the open canvas at the screen centre (one undo step). Returns the node id. */
export function addItemToCanvas(item: LibraryItem): string {
  const spec = specOfItem(item);
  const isImage = (item.mediaKind ?? "video") === "image";
  const isAudio = item.mediaKind === "audio";
  const h = isAudio ? 150 : 300;
  const ar = item.width && item.height ? item.width / item.height : 9 / 16;
  const w = isAudio ? 300 : Math.min(560, Math.max(110, Math.round(h * ar)));
  const rf = getRf();
  const center = rf ? rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) : { x: 200, y: 200 };
  const store = canvasStore.getState();
  const pos = cascadeFrom(center, store.nodes);
  const id = newId("asset");
  store.snapshot();
  store.mutate(
    (d) => ({
      nodes: [
        ...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
        {
          id,
          type: "asset",
          position: pos,
          width: w,
          height: h,
          selected: true,
          data: {
            kind: isAudio ? "audio" : isImage ? "image" : "video",
            status: "ready",
            libraryItemId: item.id,
            name: item.name,
            path: spec.path,
            blobKey: item.mediaBlobKey,
            posterKey: item.posterKey,
            width: item.width,
            height: item.height,
            durationSec: item.durationSec,
          },
        } as never,
      ],
      edges: d.edges,
    }),
    { snapshot: false },
  );
  return id;
}

export interface ScreenshotPlacement {
  /** library id of the ingested screenshot (mediaKind image) */
  itemId: string;
  /** library id of the clip the shot was taken from */
  sourceItemId: string;
  name: string;
  width: number;
  height: number;
}

/**
 * The node-insert half of takeScreenshot: an image asset in a ROW to the
 * right of the source video node (next free slot, never a stack). Returns
 * the node id, or null when the source video is not on the open canvas.
 * Phase 2: the id comes from newId (C18).
 */
export function placeScreenshotNode(p: ScreenshotPlacement): string | null {
  const cs = canvasStore.getState();
  const srcNode = cs.nodes.find((n) => (n.data as { libraryItemId?: string }).libraryItemId === p.sourceItemId);
  if (!srcNode) return null;
  const w = srcNode.measured?.width ?? (typeof srcNode.width === "number" ? srcNode.width : 200);
  const ar = p.width / p.height;
  const nh = (srcNode.measured?.height as number | undefined) ?? (typeof srcNode.height === "number" ? srcNode.height : 300);
  const nw = Math.min(720, Math.max(110, Math.round(nh * ar)));
  const bandTop = srcNode.position.y - 40;
  const bandBottom = srcNode.position.y + nh + 40;
  let x = srcNode.position.x + w + 28;
  for (const n of cs.nodes) {
    if (n.id === srcNode.id) continue;
    if (n.position.y + ((n.measured?.height as number) ?? (typeof n.height === "number" ? n.height : 0)) < bandTop) continue;
    if (n.position.y > bandBottom) continue;
    const right = n.position.x + ((n.measured?.width as number) ?? (typeof n.width === "number" ? n.width : 200));
    if (right > x - 24 && n.position.x < x + nw + 4000) x = Math.max(x, right + 24);
  }
  const id = newId("asset");
  cs.snapshot();
  cs.mutate(
    (d) => ({
      nodes: [
        ...d.nodes,
        {
          id,
          type: "asset",
          position: { x, y: srcNode.position.y },
          width: nw,
          height: nh,
          data: {
            kind: "image",
            status: "ready",
            name: p.name,
            path: "",
            blobKey: `libmedia:${p.itemId}`,
            width: p.width,
            height: p.height,
            libraryItemId: p.itemId,
          },
        } as never,
      ],
      edges: d.edges,
    }),
    { snapshot: false },
  );
  return id;
}
