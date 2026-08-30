/**
 * "Copy to artboard": double-clicking a prompt image drops it onto the
 * current canvas as a blob-backed image card at the viewport center,
 * selected and ready to wire into a generator.
 */
import { canvasStore } from "../../state/canvasStore";
import { getRf } from "../../canvas/rfInstance";
import { newId } from "../../utils/ids";
import { dispatchFromPrompts, notify } from "./store";
import type { PromptImage } from "./types";

export function sendPromptImageToCanvas(img: PromptImage, promptTitle: string): void {
  const rf = getRf();
  const center = rf
    ? rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
    : { x: 0, y: 0 };
  const id = newId("asset");
  canvasStore.getState().mutate((draft) => ({
    nodes: [
      ...draft.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
      {
        id,
        type: "asset",
        position: { x: center.x - 88, y: center.y - 155 },
        selected: true,
        data: {
          path: "",
          blobKey: img.blobKey,
          posterKey: img.blobKey,
          name: promptTitle,
          kind: "image",
          status: "ready",
          width: img.width,
          height: img.height,
          origin: "uploaded",
        },
      },
    ],
    edges: draft.edges,
  }));
  dispatchFromPrompts("view.set", { view: "canvas" }); // through the SDK, not a store call (I12)
  notify("Copied to canvas");
}
