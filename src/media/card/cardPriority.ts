/**
 * A card's media priority (the card media standard R3): the scheduler runs
 * the lowest number first.
 *
 * - interactive (0): the card is selected (so also inspected) or hovered;
 * - visible (1): inside the settled view;
 * - near (2): within one view-size of it;
 * - background (3): anywhere else — started only in idle time.
 *
 * An owner the canvas does not know (a surface off the canvas) counts as
 * visible. `cardPriorityOf` is pure; `useCardPriority` reads the graph
 * index's per-id facts, the one hover slot and the visibility store — never
 * the whole graph, never per frame.
 */
import { useCallback, useSyncExternalStore } from "react";
import { PRIORITY, type NeedPriority } from "../../kernel/media/scheduler";
import { canvasIndex } from "../../state/canvasIndex";
import { useApp } from "../../state/appStore";
import { useCardVisibility, type CardVisibility } from "../../canvas/cardVisibility";

export function cardPriorityOf(i: { selected: boolean; hovered: boolean; visibility: CardVisibility | undefined }): NeedPriority {
  if (i.selected || i.hovered) return PRIORITY.interactive;
  if (i.visibility === "near") return PRIORITY.near;
  if (i.visibility === "background") return PRIORITY.background;
  return PRIORITY.visible;
}

export function useCardPriority(nodeId: string): NeedPriority {
  const subscribe = useCallback((cb: () => void) => canvasIndex.subscribeId(nodeId, cb), [nodeId]);
  const getSelected = () => canvasIndex.current().factsById.get(nodeId)?.selected ?? false;
  const selected = useSyncExternalStore(subscribe, getSelected, getSelected);
  const hovered = useApp((s) => s.hover?.nodeId === nodeId);
  const visibility = useCardVisibility(nodeId);
  return cardPriorityOf({ selected, hovered, visibility });
}
