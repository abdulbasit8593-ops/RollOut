/**
 * The Terminal drawer's cost is O(lines on screen) (R6) — a grep gate:
 * the drawer maps the WINDOW's rows (never every visible line), each row is a
 * memoized TermLine with a counted height, nothing asks the layout how tall
 * the list is (no scrollHeight), and the shell bar reads the log's counters,
 * never its lines.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** the source without comments: a rule the code must follow, not the prose */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("the Terminal drawer is windowed", () => {
  const panel = code("src/plugins/terminal/TerminalPanel.tsx");

  it("maps the window's rows, not every visible line", () => {
    expect(panel).toMatch(/windowAt\(/);
    expect(panel).toMatch(/layoutRows\(/);
    expect(panel).toMatch(/visible\.slice\(win\.start, win\.end\)/);
    expect(panel).toMatch(/shown\.map\(/);
    expect(panel).not.toMatch(/visible\.map\(\s*\(?e\)?\s*=>\s*\(?\s*<TermLine/);
  });

  it("TermLine is memoized and gets its counted height", () => {
    expect(panel).toMatch(/const TermLine = memo\(function TermLine/);
    expect(panel).toMatch(/<TermLine key=\{e\.id\} e=\{e\} height=\{/);
  });

  it("never reads scrollHeight; autoscroll writes the counted total", () => {
    expect(panel).not.toMatch(/scrollHeight/);
    expect(panel).toMatch(/scrollTop = totalH/);
  });

  it("the lines come from termLog per version (no whole-ring store subscription)", () => {
    expect(panel).toMatch(/useTermVersion\(\)/);
    expect(panel).toMatch(/termLog\.entries\(\)/);
    expect(panel).not.toMatch(/s\.entries/);
  });
});

describe("the shell bar and the Processes tab read counters", () => {
  it("ShellBar never mentions entries", () => {
    expect(read("src/shell/ShellBar.tsx")).not.toMatch(/entries/);
    expect(code("src/shell/ShellBar.tsx")).toMatch(/useTermCounts\(\)/);
  });
  it("ProcessesView counts lines with the counters", () => {
    const pv = code("src/plugins/processes/ProcessesView.tsx");
    expect(pv).toMatch(/useTermCounts\(\)\.total/);
    expect(pv).not.toMatch(/s\.entries\.length/);
  });
  it("the store keeps UI state only: no entries array, no per-line zustand set", () => {
    const store = code("src/plugins/terminal/store.ts");
    expect(store).not.toMatch(/entries: \[\]/);
    expect(store).not.toMatch(/unseenErrors:/);
  });
});
