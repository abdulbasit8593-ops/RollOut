/**
 * Level-of-detail switch: when zoomed far out, asset cards stop rendering
 * their poster <img> and become flat colored rectangles. ONE component
 * subscribes to the zoom level; nodes just read the boolean from context,
 * so 2,000 cards don't each watch the viewport.
 */
import { createContext, type ReactNode } from "react";
import { useStore } from "@xyflow/react";

export const LOD_THRESHOLD = 0.28;

export const LodContext = createContext(false);

export function LodProvider({ children }: { children: ReactNode }) {
  const low = useStore((s) => s.transform[2] < LOD_THRESHOLD);
  return <LodContext.Provider value={low}>{children}</LodContext.Provider>;
}
