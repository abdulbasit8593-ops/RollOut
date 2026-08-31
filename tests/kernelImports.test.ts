import { describe, expect, it } from "vitest";

/**
 * The spec §4 folder rule: nothing under src/kernel/ may load React, React
 * Flow, Tauri, zustand or a slice/feature folder at runtime. Sources are read
 * through Vite's raw glob (no node:fs — tsconfig has no @types/node), so this
 * runs unchanged under vitest's node environment.
 */
const SOURCES = import.meta.glob("/src/kernel/**/*.{ts,tsx,mts,js,jsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Bare packages a kernel module may never load at runtime. */
const FORBIDDEN_PACKAGES = [/^react(-dom)?(\/|$)/, /^@xyflow\//, /^@tauri-apps\//, /^zustand(\/|$)/];

/** App folders under src/ that are slices/features — a resolved relative import may not land in them. */
const SLICES = new Set([
  "state", "canvas", "gen", "media", "library", "docs", "prompts", "gallery", "terminal", "projects", "platform", "storage", "preview", "panels", "shortcuts", "commands", "plugins",
  "agent", // Phase 10 review: the tool layer pulls Tauri + stores — the kernel may not reach it
  "worker", // Phase 11: the wiring pulls Tauri + stores — the kernel may not reach it
]);

/** Runtime import/export-from/dynamic-import specifiers only — `import type` / `export type` are erased by tsc. */
export function runtimeImports(src: string): string[] {
  const specs: string[] = [];
  let m: RegExpExecArray | null;
  const fromRe = /^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]/gm;
  while ((m = fromRe.exec(src))) specs.push(m[1]);
  const sideRe = /^\s*import\s+['"]([^'"]+)['"]/gm;
  while ((m = sideRe.exec(src))) specs.push(m[1]);
  const dynRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynRe.exec(src))) specs.push(m[1]);
  return specs;
}

/** Resolve a relative specifier against the importing file's glob key (e.g. "/src/kernel/runs/x.ts"). */
export function resolveSpecifier(file: string, spec: string): string {
  if (!spec.startsWith(".")) return spec;
  const parts = file.split("/").slice(0, -1);
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

export function offendersIn(file: string, src: string): string[] {
  const out: string[] = [];
  for (const spec of runtimeImports(src)) {
    if (FORBIDDEN_PACKAGES.some((re) => re.test(spec))) out.push(`${file} → ${spec}`);
    else if (spec.startsWith(".")) {
      const r = resolveSpecifier(file, spec);
      if (r.startsWith("/src/") && !r.startsWith("/src/kernel/") && SLICES.has(r.split("/")[2])) out.push(`${file} → ${spec} (resolves to ${r})`);
    }
  }
  return out;
}

describe("kernel folder rule (§4)", () => {
  it("src/kernel/protocol exists and no .tsx file lives under src/kernel", () => {
    const keys = Object.keys(SOURCES);
    expect(keys).toContain("/src/kernel/protocol/index.ts");
    expect(keys).toContain("/src/kernel/registry/nodeTypes.ts"); // Phase 6: the rule must keep covering the registries
    expect(keys).toContain("/src/kernel/registry/dataTypes.ts");
    expect(keys).toContain("/src/kernel/plugins/host.ts"); // Phase 7: the host and the UI registries too
    expect(keys).toContain("/src/kernel/registry/ui.ts");
    expect(keys.filter((k) => k.endsWith(".tsx") || k.endsWith(".jsx"))).toEqual([]);
  });

  it("no kernel module has a runtime import of React, React Flow, Tauri, zustand or a slice folder", () => {
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(SOURCES)) offenders.push(...offendersIn(file, src));
    expect(offenders).toEqual([]);
  });

  it("the checker sees static, side-effect, multi-line and dynamic imports and ignores type-only ones", () => {
    const sample = [
      'import { z } from "zod";',
      'import type { GenStatus } from "../../types";',
      'export type { X } from "./x";',
      'export * from "./ids";',
      'import "./side";',
      "import {",
      "  a,",
      '} from "./multi";',
      'const m = await import("./lazy");',
    ].join("\n");
    expect(runtimeImports(sample)).toEqual(["zod", "./ids", "./multi", "./side", "./lazy"]);
  });

  it("resolves relative specifiers so the kernel's own media/ folder is allowed but the app's media/ is not", () => {
    expect(offendersIn("/src/kernel/runs/x.ts", 'import { mint } from "../media/urlCache";')).toEqual([]);
    expect(offendersIn("/src/kernel/runs/x.ts", 'import { usePosterUrl } from "../../media/posterUrls";')).toHaveLength(1);
    expect(offendersIn("/src/kernel/protocol/x.ts", 'import { useApp } from "../../state/appStore";')).toHaveLength(1);
    expect(offendersIn("/src/kernel/protocol/x.ts", 'import { newId } from "../../utils/ids";')).toEqual([]);
    expect(offendersIn("/src/kernel/protocol/x.ts", 'const x = await import("react");')).toHaveLength(1);
  });
});

describe("the kernel folders the rule must keep covering", () => {
  it("sees the Phase 4/5 kernel files (deleting a folder must not silently shrink the rule)", () => {
    const keys = Object.keys(SOURCES);
    expect(keys).toEqual(
      expect.arrayContaining([
        "/src/kernel/runs/runRegistry.ts",
        "/src/kernel/media/urlCache.ts",
        "/src/kernel/media/probeCache.ts",
        "/src/kernel/media/mediaService.ts",
        "/src/kernel/services/kernelDb.ts",
        "/src/kernel/services/databases.ts",
        "/src/kernel/kernel.ts",
        "/src/kernel/plugins/installed.ts", // Phase 8: the installed-plugins loader stays under the rule
        "/src/kernel/services/pluginStateIdb.ts",
        "/src/kernel/docs/docsIndex.ts",
        "/src/kernel/agent/bridge.ts", // Phase 10: the agent router may never import Tauri or src/platform
        "/src/kernel/services/historyIdb.ts", // Phase 12: the durable-history adapter stays under the rule
        "/src/kernel/services/history.ts", // Phase 12: the history service (injected persistence, no stores)
        "/src/kernel/workers/client.ts", // Phase 11: the worker client — injected transport, never Tauri
        "/src/kernel/protocol/worker.ts", // Phase 11: the NDJSON worker wire (zod is the authority)
      ]),
    );
  });
});
