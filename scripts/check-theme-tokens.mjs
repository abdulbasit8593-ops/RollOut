#!/usr/bin/env node
// Phase 7, P7.4 — the theme-token gate (part of `npm run check` and verify.sh).
// vitest does not hand tests the stylesheet text (CSS is not processed in the
// Node environment), so this script is the stylesheet's test:
//   1. DEFAULT_TOKENS (src/theme/themes.ts) is byte-for-byte the :root block;
//   2. the literal-colour RATCHET: below :root only the baseline one-off tints
//      remain (scripts/theme-literals.baseline.txt) — a new literal fails,
//      a removed one is reported and the baseline may be tightened;
//   3. no raw mono font stack remains.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const themes = readFileSync(new URL("../src/theme/themes.ts", import.meta.url), "utf8");
const baselineUrl = new URL("./theme-literals.baseline.txt", import.meta.url);
const update = process.argv.includes("--update");

const start = css.indexOf(":root {");
const end = css.indexOf("}", start);
const rootBlock = css.slice(start, end);
const below = css.slice(end + 1);

const root = {};
for (const m of rootBlock.matchAll(/^\s*(--[a-z0-9-]+):\s*(.+?);\s*$/gm)) root[m[1]] = m[2];
const tsBlock = themes.slice(themes.indexOf("export const DEFAULT_TOKENS"), themes.indexOf("};", themes.indexOf("export const DEFAULT_TOKENS")));
const defaults = {};
for (const m of tsBlock.matchAll(/"(--[a-z0-9-]+)":\s*(?:"([^"]*)"|'([^']*)')/g)) defaults[m[1]] = m[2] ?? m[3];

const problems = [];
const rk = Object.keys(root).sort();
const dk = Object.keys(defaults).sort();
if (JSON.stringify(rk) !== JSON.stringify(dk)) problems.push(`token NAMES differ — :root has ${rk.filter((k) => !dk.includes(k)).join(", ") || "nothing extra"}; DEFAULT_TOKENS has ${dk.filter((k) => !rk.includes(k)).join(", ") || "nothing extra"}`);
for (const k of rk) if (defaults[k] !== undefined && defaults[k] !== root[k]) problems.push(`token ${k}: :root says ${root[k]}, DEFAULT_TOKENS says ${defaults[k]}`);

const literals = new Set();
for (const m of below.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi)) literals.add(m[0].toLowerCase().replace(/\s+/g, ""));
const current = [...literals].sort();
if (update || !existsSync(baselineUrl)) {
  writeFileSync(baselineUrl, current.join("\n") + "\n");
  console.log(`theme literals baseline written: ${current.length} distinct one-off tints`);
} else {
  const baseline = readFileSync(baselineUrl, "utf8").split("\n").filter(Boolean);
  const added = current.filter((x) => !baseline.includes(x));
  const removed = baseline.filter((x) => !current.includes(x));
  if (added.length) problems.push(`NEW literal colours below :root (use a token, or run with --update and justify it in theming.md): ${added.join(", ")}`);
  if (removed.length) console.log(`theme literals: ${removed.length} fewer than the baseline (${removed.join(", ")}) — run \`node scripts/check-theme-tokens.mjs --update\` to tighten it`);
}
if (/font-family:\s*ui-monospace/.test(below)) problems.push("a raw ui-monospace stack remains below :root — use var(--font-mono)");

// 4. every FALLBACK-LESS var(--x) used below :root must resolve to a :root
//    token — an unresolvable var() silently voids the whole declaration
//    (FP1-1 review: .unknown-card lost its entire border to a misspelled
//    token and nothing went red). A var() WITH a fallback (var(--x, 120px))
//    is exempt: the fallback makes it valid by construction.
const defined = new Set(rk);
const used = new Set();
for (const m of below.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/gi)) used.add(m[1]);
const unresolved = [...used].filter((t) => !defined.has(t)).sort();
if (unresolved.length) problems.push(`var() of UNDEFINED tokens below :root (a typo silently voids the declaration — define the token or give the var() a fallback): ${unresolved.join(", ")}`);

if (problems.length) {
  console.error("theme-token gate FAILED:\n  " + problems.join("\n  "));
  process.exit(1);
}
console.log(`theme-token gate OK: ${rk.length} tokens, ${current.length} one-off literals pinned`);
