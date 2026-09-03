// FP1-1 task 3a: move the provider-agnostic gen files into src/plugins/gen-kit/
// and rewrite every import specifier by RESOLUTION (never string matching):
// each relative specifier is resolved against its importing file; if it lands
// on a moved file's old path, it is rewritten to the correct relative path to
// the new location. One shot; tsc is the verifier afterward.
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const MOVED = ["genFeature.ts", "jobQueue.ts", "abortable.ts", "placeholder.ts", "runKey.ts", "batchOps.ts", "engine.ts", "EngineChip.tsx"];
const OLD_DIR = path.join(ROOT, "src", "gen");
const NEW_DIR = path.join(ROOT, "src", "plugins", "gen-kit");

const oldAbs = new Map(); // resolved old path (no ext) -> new path (no ext)
for (const f of MOVED) {
  const noExt = f.replace(/\.(ts|tsx)$/, "");
  oldAbs.set(path.join(OLD_DIR, noExt), path.join(NEW_DIR, noExt));
}

const { mkdirSync } = await import("node:fs");
mkdirSync(NEW_DIR, { recursive: true });
for (const f of MOVED) execSync(`git mv "src/gen/${f}" "src/plugins/gen-kit/${f}"`, { cwd: ROOT });

function* walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === "node_modules" || e === "dist" || e === ".git") continue;
      yield* walk(p);
    } else if (/\.(ts|tsx|mts|mjs)$/.test(e)) yield p;
  }
}

const SPEC_RE = /(from\s+|import\s*\(\s*|require\(\s*)(["'])([^"']+)\2/g;
const { existsSync } = await import("node:fs");
const moduleExists = (noExt) => [".ts", ".tsx", "/index.ts", ".mts", ".css"].some((s) => existsSync(noExt + s)) || existsSync(noExt);
let filesTouched = 0;
let specsRewritten = 0;
for (const dir of [path.join(ROOT, "src"), path.join(ROOT, "tests"), path.join(ROOT, "scripts")]) {
  for (const file of walk(dir)) {
    const src = readFileSync(file, "utf8");
    const fileDir = path.dirname(file);
    const isMovedFile = fileDir === NEW_DIR && MOVED.includes(path.basename(file));
    let changed = false;
    const out = src.replace(SPEC_RE, (m, lead, q, spec) => {
      if (!spec.startsWith(".")) return m;
      // moved files resolve their OWN specifiers against their ORIGINAL home
      const baseDir = isMovedFile ? OLD_DIR : fileDir;
      const resolved = path.resolve(baseDir, spec);
      let target = oldAbs.get(resolved); // pointing at a moved file → its new home
      if (!target && isMovedFile) {
        if (!moduleExists(resolved)) return m; // not a real old-home module (defensive)
        target = resolved; // an un-moved module — keep pointing at it from the new home
      }
      if (!target) return m;
      let rel = path.relative(fileDir, target).replace(/\\/g, "/");
      if (!rel.startsWith(".")) rel = "./" + rel;
      if (rel === spec) return m;
      changed = true;
      specsRewritten++;
      return `${lead}${q}${rel}${q}`;
    });
    if (changed) {
      writeFileSync(file, out, "utf8");
      filesTouched++;
    }
  }
}
console.log(`moved ${MOVED.length} files; rewrote ${specsRewritten} specifiers in ${filesTouched} files`);
