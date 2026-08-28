import { describe, expect, it } from "vitest";
import { CELL_H, CELL_W, GRID_COLS, gridPositions } from "../src/media/gridPlace";

describe("gridPositions", () => {
  it("centers a single item on the drop point", () => {
    const [p] = gridPositions(1, { x: 100, y: 50 });
    expect(p).toEqual({ x: 100, y: 50 });
  });

  it("produces unique, non-overlapping cell positions", () => {
    const positions = gridPositions(30, { x: 0, y: 0 });
    const keys = new Set(positions.map((p) => `${p.x},${p.y}`));
    expect(keys.size).toBe(30);
    // neighbors are exactly one cell apart
    expect(positions[1].x - positions[0].x).toBe(CELL_W);
    expect(positions[GRID_COLS].y - positions[0].y).toBe(CELL_H);
  });

  it("wraps rows at GRID_COLS", () => {
    const positions = gridPositions(GRID_COLS + 1, { x: 0, y: 0 });
    expect(positions[GRID_COLS].y).toBeGreaterThan(positions[0].y);
  });
});
