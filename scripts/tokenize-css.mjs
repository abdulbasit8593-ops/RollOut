#!/usr/bin/env node
// Phase 7, P7.4 — the mechanical token pass over src/styles.css.
// Replaces every literal colour / radius / mono stack that has a semantic token
// with `var(--token)` BELOW the :root block, rewrites the :root block from the
// DEFAULT map in src/theme/themes.ts, and prints per-token counts plus the
// literals that stay (one-off tints — listed in docs/handbook/theming.md).
// Idempotent: a second run finds nothing to replace.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../src/styles.css", import.meta.url);
const THEMES = new URL("../src/theme/themes.ts", import.meta.url);

// the DEFAULT map, read from the TypeScript source (no build step for a script)
const src = readFileSync(THEMES, "utf8");
const block = src.slice(src.indexOf("export const DEFAULT_TOKENS"), src.indexOf("};", src.indexOf("export const DEFAULT_TOKENS")));
const tokens = {};
for (const m of block.matchAll(/"(--[a-z0-9-]+)":\s*(?:"([^"]*)"|'([^']*)')/g)) tokens[m[1]] = m[2] ?? m[3];

const css = readFileSync(FILE, "utf8");
const rootStart = css.indexOf(":root {");
const rootEnd = css.indexOf("}", rootStart) + 1;
const head = css.slice(0, rootStart);
const body = css.slice(rootEnd);

// ---- the :root block, regenerated from the map (comments say what each group is)
const groups = [
  ["surfaces — the app's black is green-tinted", ["--bg", "--bg-deep", "--bg-sunken", "--bg-well", "--panel", "--panel-2", "--panel-3", "--border", "--border-2", "--border-strong"]],
  ["text", ["--text", "--text-bright", "--text-soft", "--text-soft-2", "--text-dim", "--text-muted", "--text-faint", "--white", "--handle"]],
  ["the accent (dark orange) and its tints", ["--accent", "--accent-lit", "--accent-soft", "--accent-12", "--accent-07", "--accent-05", "--accent-55"]],
  ["identities", ["--video", "--image", "--note", "--media", "--blue", "--pink"]],
  ["states", ["--danger", "--danger-soft", "--danger-2", "--danger-3", "--salmon", "--ok", "--warn"]],
  ["overlays", ["--overlay-72", "--overlay-50"]],
  ["the canvas", ["--edge", "--edge-default", "--edge-dim", "--edge-dim-lit", "--grid-dot", "--minimap-bg", "--minimap-mask", "--selection-outline", "--timeline-shade", "--wave", "--wave-dim"]],
  ["shape", ["--radius-sm", "--radius", "--radius-lg", "--radius-pill", "--shadow"]],
  ["type — Inter for UI, Poppins for titles, a mono for logs (a theme may swap installed fonts)", ["--font-ui", "--font-head", "--font-mono"]],
];
let root = ":root {\n";
for (const [title, names] of groups) {
  root += `  /* ${title} */\n`;
  for (const n of names) {
    if (!(n in tokens)) throw new Error(`token ${n} missing from DEFAULT_TOKENS`);
    root += `  ${n}: ${tokens[n]};\n`;
  }
}
root += "  font-family: var(--font-ui);\n  font-size: 13px;\n}";

// ---- literal → token (colours first; longer/more specific patterns before shorter ones)
const colourMap = [];
for (const [name, value] of Object.entries(tokens)) {
  if (name.startsWith("--font") || name.startsWith("--radius") || name === "--shadow") continue;
  if (value.startsWith("#")) {
    colourMap.push([new RegExp(value.replace("#", "#") + "(?![0-9a-fA-F])", "gi"), `var(${name})`, name]);
    if (value.length === 4) colourMap.push([new RegExp("#" + value[1] + value[1] + value[2] + value[2] + value[3] + value[3] + "(?![0-9a-fA-F])", "gi"), `var(${name})`, name]);
  } else if (value.startsWith("rgba")) {
    const nums = value.match(/[\d.]+/g);
    const re = new RegExp("rgba\\(\\s*" + nums.map((n) => n.replace(".", "\\.")).join("\\s*,\\s*") + "\\s*\\)", "g");
    colourMap.push([re, `var(${name})`, name]);
  }
}
const counts = {};
let out = body;
for (const [re, repl, name] of colourMap) {
  out = out.replace(re, () => {
    counts[name] = (counts[name] ?? 0) + 1;
    return repl;
  });
}
// radii: the four common values only (exact declarations)
for (const [px, name] of [["999px", "--radius-pill"], ["14px", "--radius-lg"], ["10px", "--radius"], ["6px", "--radius-sm"]]) {
  out = out.replace(new RegExp(`border-radius:\\s*${px}(?=\\s*[;}!])`, "g"), () => {
    counts[name] = (counts[name] ?? 0) + 1;
    return `border-radius: var(${name})`;
  });
}
// the mono stack
out = out.replace(/font-family:\s*ui-monospace,\s*monospace/g, () => {
  counts["--font-mono"] = (counts["--font-mono"] ?? 0) + 1;
  return "font-family: var(--font-mono)";
});
out = out.replace(/var\(--font-mono,\s*ui-monospace,\s*monospace\)/g, "var(--font-mono)");

writeFileSync(FILE, head + root + out);

// ---- report
const remaining = new Map();
for (const m of out.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)) remaining.set(m[0].toLowerCase().replace(/\s+/g, ""), (remaining.get(m[0].toLowerCase().replace(/\s+/g, "")) ?? 0) + 1);
console.log("replaced per token:");
for (const [k, v] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
console.log(`remaining literal colours below :root: ${[...remaining.values()].reduce((a, b) => a + b, 0)} occurrences, ${remaining.size} distinct`);
for (const [k, v] of [...remaining.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v}`);
