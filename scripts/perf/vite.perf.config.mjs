/**
 * The benchmark's own Vite config: the app's vite.config.ts, plus
 *  - its OWN dependency cache (scripts/perf/.vite-cache, or BCV_PERF_CACHE) so a bench
 *    server never rewrites the pre-bundled deps under a dev server the user is running on 5173,
 *  - its own port (5199 for the bench, BCV_PERF_PORT for the smoke; strict — never 5173),
 *  - no HMR and no file watcher: an edit made while the bench runs must not reload
 *    the page in the middle of a measurement.
 * Run from the repo root (the base config reads ./package.json relative to cwd).
 */
import { mergeConfig } from "vite";
import base from "../../vite.config.ts";

const port = Number(process.env.BCV_PERF_PORT || 5199);
if (port === 5173) throw new Error("the bench never uses 5173 (the user's dev server)");

const merged = mergeConfig(base, {
  cacheDir: process.env.BCV_PERF_CACHE || "scripts/perf/.vite-cache",
  server: { port, strictPort: true, hmr: false },
  preview: { port, strictPort: true },
  logLevel: "warn",
});
merged.server.watch = null; // Vite 7: null = no watcher at all (mergeConfig cannot express "remove")
delete merged.test; // vitest-only key

export default merged;
