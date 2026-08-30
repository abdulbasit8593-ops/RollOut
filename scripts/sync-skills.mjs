#!/usr/bin/env node
// Phase 8, P8.4 — docs-as-skills: mirror each IN-REPO plugin's docs/ into
// .claude/skills/bcv-plugin-<id>/ (index.md → SKILL.md with the AUTO-SYNCED
// marker after the frontmatter; docs/references/* copied). One file now
// serves three consumers: the plugin folder, the Docs Hub, and Claude Code.
//
// Hand-written skills are NEVER touched: only folders whose SKILL.md carries
// the marker are ever overwritten or deleted. Idempotent — running twice
// changes nothing.
//
// Usage:
//   node scripts/sync-skills.mjs          write the mirrors (the pre-commit hook runs this and stages them)
//   node scripts/sync-skills.mjs --check  write NOTHING; exit 1 when a mirror is missing, stale or orphaned (part of npm run check)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGINS_DIR = join(ROOT, "src", "plugins");
const SKILLS_DIR = join(ROOT, ".claude", "skills");
const CHECK = process.argv.includes("--check");
// The FULL comment prefix, not a bare word: a hand-written skill whose PROSE merely mentions
// "AUTO-SYNCED" must never be mistaken for a mirror (that once deleted bcv-plugin-author — Phase 9 fix).
const MARKER = "<!-- AUTO-SYNCED from src/plugins/";
const markerFor = (id) => `<!-- AUTO-SYNCED from src/plugins/${id}/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->`;

/** index.md → SKILL.md: the marker goes right after the frontmatter block. */
function toSkill(id, md) {
  const lines = md.split("\n");
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) return [...lines.slice(0, end + 1), markerFor(id), ...lines.slice(end + 1)].join("\n");
  }
  return `${markerFor(id)}\n\n${md}`;
}

function listFiles(dir, rel = "") {
  const out = [];
  for (const e of readdirSync(dir)) {
    const abs = join(dir, e);
    if (statSync(abs).isDirectory()) out.push(...listFiles(abs, `${rel}${e}/`));
    else out.push(`${rel}${e}`);
  }
  return out;
}

// 1) what SHOULD exist: skill-folder name → { file → content }
const expected = new Map();
for (const id of readdirSync(PLUGINS_DIR)) {
  const docsDir = join(PLUGINS_DIR, id, "docs");
  const indexPath = join(docsDir, "index.md");
  if (!existsSync(indexPath)) continue;
  const files = new Map();
  files.set("SKILL.md", toSkill(id, readFileSync(indexPath, "utf8")));
  const refsDir = join(docsDir, "references");
  if (existsSync(refsDir)) for (const rel of listFiles(refsDir)) files.set(`references/${rel}`, readFileSync(join(refsDir, rel), "utf8"));
  expected.set(`bcv-plugin-${id}`, files);
}

// 2) compare with what IS there
const drift = [];
for (const [folder, files] of expected) {
  const base = join(SKILLS_DIR, folder);
  for (const [rel, content] of files) {
    const abs = join(base, rel);
    const current = existsSync(abs) ? readFileSync(abs, "utf8") : null;
    if (current !== content) {
      drift.push(`${folder}/${rel}${current === null ? " (missing)" : " (stale)"}`);
      if (!CHECK) {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
      }
    }
  }
  // files inside a MIRRORED folder that no source produces any more (a removed reference)
  if (existsSync(base)) {
    const skill = join(base, "SKILL.md");
    const mirrored = existsSync(skill) && readFileSync(skill, "utf8").includes(MARKER);
    if (mirrored) {
      for (const rel of listFiles(base)) {
        if (!files.has(rel)) {
          drift.push(`${folder}/${rel} (orphaned)`);
          if (!CHECK) rmSync(join(base, rel));
        }
      }
    }
  }
}

// 3) whole mirrored folders whose source plugin docs are GONE (never a hand-written skill)
if (existsSync(SKILLS_DIR)) {
  for (const folder of readdirSync(SKILLS_DIR)) {
    if (!folder.startsWith("bcv-plugin-") || expected.has(folder)) continue;
    const skill = join(SKILLS_DIR, folder, "SKILL.md");
    if (existsSync(skill) && readFileSync(skill, "utf8").includes(MARKER)) {
      drift.push(`${folder} (source gone)`);
      if (!CHECK) rmSync(join(SKILLS_DIR, folder), { recursive: true });
    }
  }
}

if (CHECK && drift.length > 0) {
  console.error(`sync-skills --check: ${drift.length} mirror(s) out of date:\n  ${drift.join("\n  ")}\nRun: node scripts/sync-skills.mjs (the pre-commit hook does this and stages .claude/skills)`);
  process.exit(1);
}
console.log(CHECK ? `sync-skills OK: ${expected.size} plugin doc(s) mirrored, no drift` : `sync-skills: ${expected.size} plugin doc(s) mirrored${drift.length > 0 ? `, ${drift.length} file(s) updated` : ", nothing to do"}`);
