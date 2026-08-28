/**
 * Where do 500 dropped files go? In a tidy grid around the drop point instead
 * of one giant pile. Cells are sized for the larger card preset so hydrated
 * landscape/portrait cards never overlap.
 */
import type { XYPosition } from "@xyflow/react";

export const GRID_COLS = 8;
export const CELL_W = 296;
export const CELL_H = 344;

export function gridPositions(count: number, origin: XYPosition): XYPosition[] {
  const cols = Math.min(GRID_COLS, Math.max(1, count));
  const rows = Math.ceil(count / cols);
  // Center the whole grid on the drop point.
  const left = origin.x - ((cols - 1) * CELL_W) / 2;
  const top = origin.y - ((rows - 1) * CELL_H) / 2;
  const out: XYPosition[] = [];
  for (let i = 0; i < count; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    out.push({ x: left + c * CELL_W, y: top + r * CELL_H });
  }
  return out;
}
