/**
 * Report a mounted <video> to the kernel slot registry (Phase 5, rule 6).
 * Call it once per component with `active` = "my <video> is in the tree
 * right now"; the slot is held while that is true and released on unmount.
 */
import { useEffect } from "react";
import { acquireVideoSlot } from "../kernel/media/videoSlots";

export function useVideoSlot(surface: string, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    return acquireVideoSlot(surface);
  }, [surface, active]);
}
