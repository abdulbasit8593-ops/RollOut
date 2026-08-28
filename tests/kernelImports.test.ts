import { describe, expect, it } from "vitest";

/**
 * The spec §4 folder rule: nothing under src/kernel/ may load React, React
 * Flow, Tauri, zustand or a slice/feature folder at runtime. Sources are read
 * through Vite's raw glob (no node:fs — tsconfig has no @types/node), so this
 * runs unchanged under vitest's node environment.
 */
const SOURCES = import.meta.glob("/src/kernel/**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Import specifiers a kernel module may never load at runtime. */
const FORBIDDEN = [
  /^react(-dom)?(\/|$)/,
  /^@xyflow\//,
  /^@tauri-apps\//,
  /^zustand(\/|$)/,
  /(^|\/)(state|canvas|gen|media|library|docs|prompts|gallery|terminal|projects|platform|storage|preview|panels|shortcuts)\//,
];

/** Runtime import/export-from specifiers only — `import type` lines are erased by tsc. */
function runtimeImports(src: string): string[] {
  const specs: string[] = [];
  const re = /^\s*(?:import|export)\s+(?!type\s)[^'"]*?from\s+['"]([^'"]+)['"]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) specs.push(m[1]);
  const side = /^\s*import\s+['"]([^'"]+)['"]/gm;
  while ((m = side.exec(src))) specs.push(m[1]);
  return specs;
}

describe("kernel folder rule (§4)", () => {
  it("src/kernel/protocol exists", () => {
    expect(Object.keys(SOURCES)).toContain("/src/kernel/protocol/index.ts");
  });

  it("no kernel module has a runtime import of React, React Flow, Tauri, zustand or a slice folder", () => {
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const spec of runtimeImports(src)) {
        if (FORBIDDEN.some((re) => re.test(spec))) offenders.push(`${file} → ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the checker itself sees runtime imports and ignores type-only ones", () => {
    const sample = `import { z } from "zod";\nimport type { GenStatus } from "../../types";\nexport * from "./ids";\nimport "./side";\n`;
    expect(runtimeImports(sample)).toEqual(["zod", "./ids", "./side"]);
  });
});
