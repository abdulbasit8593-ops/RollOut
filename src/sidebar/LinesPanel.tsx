/**
 * The Lines & B-Rolls panel of the left dock (FP1-4): the navigator that
 * used to be the whole left rail (`LeftRail` → `linesOpen` → `LinesNav`),
 * now one of the dock's panels — its width is the dock's, its open state
 * the dock's; nothing else about it changed.
 */
import { LinesNav } from "../canvas/LinesNav";

export function LinesPanel() {
  return <LinesNav />;
}
