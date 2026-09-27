/**
 * The Library preview's HANDLE: what the key router's `library.preview`
 * bindings (keys.ts) act on. The mounted preview pane (ItemPreview) sets it
 * on mount and clears it on unmount; with no pane the handle is null and
 * every preview binding answers null — the key is not consumed. A module
 * value, not a store: nothing renders from it, the bindings read it at press
 * time.
 */
export interface PreviewHandle {
  /** the item the pane shows */
  itemId: string;
  /** the pane's <video> (null for an image or before the media resolves) */
  video(): HTMLVideoElement | null;
  /** where a restart plays from: the item's In point */
  inSec(): number;
  /** move the In / Out point by one nudge (the live value follows; one commit after the last press) */
  nudge(which: "in" | "out", dir: -1 | 1): void;
  /** copy the item's picture to the clipboard; false when the item is not an image */
  copyImage(): boolean;
  /** a screenshot of the frame the pane shows */
  screenshot(): void;
  /** close the pane */
  close(): void;
}

let current: PreviewHandle | null = null;

/** the pane mounted: its handle (the disposer clears it only if it is still this one) */
export function setPreviewHandle(h: PreviewHandle): () => void {
  current = h;
  return () => {
    if (current === h) current = null;
  };
}

export function previewHandle(): PreviewHandle | null {
  return current;
}
