#!/usr/bin/env node
/**
 * Phase 11: build the media-worker binary (release) and place it where Tauri's
 * `bundle.externalBin` expects it: src-tauri/binaries/<name>-<triple>.exe —
 * the conf entry is "binaries/media-worker" and Tauri appends the host triple
 * and extension itself; a missing file fails `tauri build` outright. The dev
 * app also probes this folder (supervisor::find_worker_exe candidate 3), so
 * running this once makes `npm run tauri dev` worker-enabled too.
 */
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const srcTauri = join(fileURLToPath(new URL("..", import.meta.url)), "src-tauri");
// the HOST triple, asked of rustc itself — a hardcoded one silently mis-names
// the binary on any other machine and fails `tauri build` with a bare ENOENT
const TRIPLE = /^host: (.+)$/m.exec(execSync("rustc -vV", { encoding: "utf8" }))?.[1];
if (!TRIPLE) throw new Error("could not read the host triple from `rustc -vV`");
const EXE = process.platform === "win32" ? ".exe" : "";

console.log("== building media-worker (release)");
execSync("cargo build --release -p media-worker", { cwd: srcTauri, stdio: "inherit" });

const out = join(srcTauri, "binaries");
mkdirSync(out, { recursive: true });
const from = join(srcTauri, "target", "release", `media-worker${EXE}`);
const to = join(out, `media-worker-${TRIPLE}${EXE}`);
copyFileSync(from, to);
console.log(`== worker binary ready: ${to}`);
