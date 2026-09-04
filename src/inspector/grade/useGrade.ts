/**
 * The grade a tab shows for a node (FP1-3): the live override while a slider
 * moves, else what the node stores, else identity. Both tabs, the section
 * header and MediaView agree on this order, so the preview and the thumb
 * never disagree.
 */
import { useCanvas } from "../../state/canvasStore";
import { useLiveEdit } from "../liveEdit";
import { DEFAULT_ADJUST, type AdjustParams } from "../../media/grade/schema";

export function useGrade(nodeId: string): AdjustParams {
  const stored = useCanvas((s) => (s.nodes.find((n) => n.id === nodeId)?.data as { adjust?: AdjustParams } | undefined)?.adjust);
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live.adjust : undefined));
  return live ?? stored ?? DEFAULT_ADJUST;
}
