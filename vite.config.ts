/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite config. `strictPort` matters for Tauri: tauri.conf.json points at 5173.
export default defineConfig({
  // one source of truth for the app version (package.json); "Copy for AI" embeds it
  define: { __APP_VERSION__: JSON.stringify((JSON.parse(readFileSync("./package.json", "utf-8")) as { version: string }).version) },
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    // NEVER watch src-tauri: cargo locks DLLs in target/ mid-compile and the
    // watcher crashes with EBUSY on Windows (killing the whole dev command).
    // Both forms on purpose — the function matcher works even where glob
    // ignores are flaky (chokidar v4 / Node 24 on Windows).
    watch: {
      ignored: [
        "**/src-tauri/**",
        (p: string) => p.replaceAll("\\", "/").includes("/src-tauri/"),
      ],
    },
  },
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"], // FP1-1: arms the provider plugin's node types (the app's registerCore chain does this in production)
    // per-file isolation is LOAD-BEARING: module-level registries (node types, inspector sections, the
    // canvas/app stores) are shared singletons that files register into at import time (e.g.
    // src/inspector/register.ts) — never run this suite with --no-isolate
    isolate: true,
  },
});
