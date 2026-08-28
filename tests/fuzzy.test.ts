import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fuzzyScore, paramsLess } from "../src/commands/fuzzy";

describe("palette fuzzy match", () => {
  it("scores subsequence matches, prefers word starts, rejects non-matches", () => {
    expect(fuzzyScore("undo", "canvas.undo Undo")).toBeGreaterThan(0);
    expect(fuzzyScore("cu", "canvas.undo Undo")).toBeGreaterThan(fuzzyScore("cu", "docs.buildCanvases Build canvases"));
    expect(fuzzyScore("zzz", "canvas.undo Undo")).toBe(0);
    expect(fuzzyScore("", "anything")).toBe(1);
    expect(fuzzyScore("UNDO", "canvas.undo")).toBeGreaterThan(0); // case-insensitive
  });

  it("paramsLess is true when {} parses", () => {
    expect(paramsLess(z.object({}))).toBe(true);
    expect(paramsLess(z.object({ pos: z.object({ x: z.number(), y: z.number() }).optional() }))).toBe(true);
    expect(paramsLess(z.object({ genId: z.string() }))).toBe(false);
    expect(paramsLess(z.object({ mode: z.enum(["safe", "purge"]) }))).toBe(false); // destructive commands keep a required param
  });
});
