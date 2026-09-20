/**
 * Level-of-detail switch: when zoomed far out, asset cards stop rendering
 * their poster <img> and become flat colored rectangles. ONE component
 * subscribes to the zoom level; nodes just read the boolean from context,
 * so 2,000 cards don't each watch the viewport.
 */
import { createContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { useStore } from "@xyflow/react";
import { perf } from "../debug/perf";

export const LOD_THRESHOLD = 0.28;

export const LodContext = createContext(false);

export function LodProvider({ children }: { children: ReactNode }) {
  const low = useStore((s) => s.transform[2] < LOD_THRESHOLD);
  // 2026-09-20: a flip re-mounts every card's picture — the HUD names it with the time the commit took
  const shown = useRef(low);
  const flipAt = useRef(0);
  if (shown.current !== low) flipAt.current = performance.now();
  useLayoutEffect(() => {
    if (shown.current === low) return;
    shown.current = low;
    perf.span(low ? "lod flip: cards → boxes" : "lod flip: boxes → cards", performance.now() - flipAt.current);
  }, [low]);
  return <LodContext.Provider value={low}>{children}</LodContext.Provider>;
}
