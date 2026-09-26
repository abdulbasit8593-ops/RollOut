/**
 * The Terminal drawer's windowing arithmetic (R6): a row's height is counted
 * from its text (monospace, character wrapping, a fixed line height), the
 * prefix sums lay the rows out, and a window picks the rows a scroll
 * position shows — the spacers and the rows always add up to the total.
 */
import { describe, expect, it } from "vitest";
import type { TermEntry } from "../src/plugins/terminal/log";
import { anchorAt, anchoredScrollTop, DETAIL_INDENT, DETAIL_LINE_MAX_CHARS, DETAIL_MAX_LINES, detailLines, headText, layoutRows, PREFIX_COLS, rowLines, TERM_LINE_H, windowAt, wrapLines } from "../src/plugins/terminal/termWindow";

const entry = (over: Partial<TermEntry> = {}): TermEntry => ({ id: 1, time: "12:34:56.789", level: "info", tag: "gen", topic: "generation", text: "", ...over });

describe("counting lines", () => {
  it("the head is `time │ LEVEL │ tag │ ` + the plugin chip + the text; the prefix is PREFIX_COLS wide with a 12-character time", () => {
    expect(headText(entry())).toHaveLength(PREFIX_COLS);
    expect(headText(entry({ text: "hi", ctx: { pluginId: "weather" } }))).toBe("12:34:56.789 │ INFO  │ gen        │ weather · hi");
  });

  it("a short line is one line; a long one wraps by characters; hard newlines count", () => {
    expect(rowLines(entry({ text: "short" }), 120)).toBe(1);
    expect(rowLines(entry({ text: "x".repeat(120 - PREFIX_COLS) }), 120)).toBe(1); // exactly full
    expect(rowLines(entry({ text: "x".repeat(121 - PREFIX_COLS) }), 120)).toBe(2);
    expect(rowLines(entry({ text: "x".repeat(400) }), 100)).toBe(Math.ceil((PREFIX_COLS + 400) / 100));
    expect(wrapLines("a\nb\n\nc", 80)).toBe(4); // an empty line is still a line
    expect(wrapLines("", 80)).toBe(1);
  });

  it("a 40-line detail is capped at DETAIL_MAX_LINES + the '… more' line; a huge line is cut", () => {
    const detail = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const shown = detailLines(detail);
    expect(shown).toHaveLength(DETAIL_MAX_LINES + 1);
    expect(shown.at(-1)).toBe(`${DETAIL_INDENT}… ${40 - DETAIL_MAX_LINES} more lines (copy the entry)`);
    expect(rowLines(entry({ text: "boom", detail }), 200)).toBe(1 + DETAIL_MAX_LINES + 1);
    expect(detailLines("a\nb   \n\n")).toEqual([`${DETAIL_INDENT}a`, `${DETAIL_INDENT}b`]); // trailing whitespace trimmed
    const cut = detailLines("y".repeat(DETAIL_LINE_MAX_CHARS * 3))[0];
    expect(cut.length).toBeLessThan(DETAIL_LINE_MAX_CHARS + 60);
    expect(cut.endsWith("… (copy the entry)")).toBe(true);
  });
});

describe("layout and the window", () => {
  const rows = [entry({ id: 1, text: "a" }), entry({ id: 2, text: "x".repeat(300) }), entry({ id: 3, text: "b", detail: "d1\nd2" }), ...Array.from({ length: 200 }, (_, i) => entry({ id: 10 + i, text: `row ${i}` }))];
  const cols = 100;
  const off = layoutRows(rows, cols);

  it("layoutRows is the prefix sum of the counted heights", () => {
    expect(off).toHaveLength(rows.length + 1);
    expect(off[0]).toBe(0);
    for (let i = 0; i < rows.length; i++) expect(off[i + 1] - off[i]).toBe(rowLines(rows[i], cols) * TERM_LINE_H);
    expect(off[1]).toBe(TERM_LINE_H);
    expect(off[2]).toBe(TERM_LINE_H + 4 * TERM_LINE_H); // 36 + 300 = 336 columns → 4 lines
    expect(off[3] - off[2]).toBe(3 * TERM_LINE_H); // the head + two detail lines
    expect(layoutRows(rows, 50)[rows.length]).toBeGreaterThan(off[rows.length]); // narrower → taller (the cache is keyed on cols)
  });

  it("windowAt at the top, the middle and the bottom: the spacers and the rows sum to totalH; the viewport is always covered", () => {
    const totalH = off[rows.length];
    const viewportH = 240;
    for (const [scrollTop, overscan] of [[0, 0], [0, 360], [1000, 0], [1000, 200], [totalH - viewportH, 0], [totalH - viewportH, 360], [totalH + 500, 0]] as const) {
      const w = windowAt(off, scrollTop, viewportH, overscan);
      const rowsH = off[w.end] - off[w.start];
      expect(w.padTop + rowsH + w.padBottom).toBe(totalH);
      expect(w.totalH).toBe(totalH);
      expect(w.start).toBeLessThan(w.end);
      const visTop = Math.min(scrollTop, totalH - 1);
      const visBottom = Math.min(totalH, scrollTop + viewportH);
      expect(off[w.start]).toBeLessThanOrEqual(Math.max(0, visTop - overscan) + 1e-9);
      if (scrollTop < totalH) expect(off[w.end]).toBeGreaterThanOrEqual(Math.min(totalH, visBottom + overscan) - 1e-9);
    }
    const top = windowAt(off, 0, viewportH, 0);
    expect(top.start).toBe(0);
    expect(top.padTop).toBe(0);
    const bottom = windowAt(off, totalH - viewportH, viewportH, 0);
    expect(bottom.end).toBe(rows.length);
    expect(bottom.padBottom).toBe(0);
    const mid = windowAt(off, 1000, viewportH, 0);
    expect(mid.end - mid.start).toBeLessThanOrEqual(Math.ceil(viewportH / TERM_LINE_H) + 1); // only what fits on screen
  });

  it("a scrolled-up view keeps its top line when older lines leave the ring (the anchor survives the shift)", () => {
    const st = off[40] + 7; // 7 px into row 40
    const a = anchorAt(rows, off, st);
    expect(a).toEqual({ id: rows[40].id, dy: 7 });
    const after = rows.slice(3); // the three oldest lines were evicted
    const offAfter = layoutRows(after, cols);
    expect(anchoredScrollTop(after, offAfter, a!)).toBe(offAfter[37] + 7);
    expect(anchoredScrollTop(after, offAfter, a!)).toBe(st - (off[3] - off[0])); // moved up by exactly what left
    expect(anchoredScrollTop(rows.slice(41), layoutRows(rows.slice(41), cols), a!)).toBeNull(); // the anchor itself left
    expect(anchorAt([], layoutRows([], cols), 0)).toBeNull();
  });

  it("an empty list is an empty window", () => {
    expect(windowAt(layoutRows([], 80), 0, 200)).toEqual({ start: 0, end: 0, padTop: 0, padBottom: 0, totalH: 0 });
  });
});
