import { describe, expect, it } from "vitest";
import { alignWords } from "../src/worker/alignWords";

describe("alignWords", () => {
  it("FR-LOC-04: known words get the times of the words heard, and a missed word is interpolated", () => {
    const heard = [
      { text: "Hello", start: 0, end: 0.4 },
      { text: "there", start: 0.5, end: 0.9 },
      // "big" was missed
      { text: "world", start: 2.0, end: 2.5 },
      { text: "dont", start: 3, end: 3.4 },
    ];
    const r = alignWords("Hello, there big WORLD! Don't", heard);
    expect(r.words.map((w) => w.matched)).toEqual([true, true, false, true, true]);
    expect(r.words[0]).toMatchObject({ start: 0, end: 0.4 });
    expect(r.words[3]).toMatchObject({ start: 2.0, end: 2.5 }); // case and punctuation do not count
    expect(r.words[4].matched).toBe(true); // nor the apostrophe
    expect(r.words[2].start).toBeCloseTo(0.9, 3); // between "there" and "world"
    expect(r.words[2].end).toBeCloseTo(2.0, 3);
    expect(r.matchedShare).toBeCloseTo(0.8, 3);
    expect(r.words.map((w) => w.index)).toEqual([0, 1, 2, 3, 4]);
  });
});
