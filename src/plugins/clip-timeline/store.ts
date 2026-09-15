/**
 * The clip timeline's UI state (2026-09-16): open / collapsed (remembered
 * per user in localStorage), the zoom (null = fit the clip), the measured
 * viewport width the fit needs, and the last hovered second. No document —
 * the clip's trim and speed live in the node's data and change through
 * `trim.set` / `speed.set`.
 */
import { create } from "zustand";

const KEY = "bcv:clip-timeline";

interface ClipTimelineState {
  open: boolean;
  /** px per second; null = fit the whole clip */
  pxPerSec: number | null;
  viewportPx: number;
  hoverSec: number | null;
  setOpen: (open: boolean) => void;
  setZoom: (pxPerSec: number | null) => void;
  setViewport: (px: number) => void;
  setHover: (sec: number | null) => void;
}

function readOpen(): boolean {
  try {
    return typeof localStorage === "undefined" ? true : localStorage.getItem(KEY) !== "closed";
  } catch {
    return true;
  }
}

export const useClipTimeline = create<ClipTimelineState>((set) => ({
  open: readOpen(),
  pxPerSec: null,
  viewportPx: 0,
  hoverSec: null,
  setOpen: (open) => {
    try {
      localStorage.setItem(KEY, open ? "open" : "closed");
    } catch {
      /* private mode */
    }
    set({ open });
  },
  setZoom: (pxPerSec) => set({ pxPerSec }),
  setViewport: (viewportPx) => set((s) => (s.viewportPx === viewportPx ? s : { viewportPx })),
  setHover: (hoverSec) => set((s) => (s.hoverSec === hoverSec ? s : { hoverSec })),
}));
