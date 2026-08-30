/**
 * The Tauri file-system adapter for the installed-plugins service (Phase 8,
 * K2/K14). Only this file touches @tauri-apps for the loader; the kernel sees
 * the PluginFs interface. Plugins live under `appDataDir()/plugins` —
 * `%APPDATA%\com.tavio.brollcanvas\plugins` on Windows (Roaming: small
 * folders, and a roaming profile carrying the user's plugins is a feature).
 *
 * `remove` is present because `fs:allow-remove` is granted SCOPED to
 * `$APPDATA/plugins/**` (Q1, C23) — the one ACL widening of Phase 8; the
 * service still tombstones if the call fails.
 *
 * Construct only inside Tauri (installedWiring checks isTauri) — the plugin
 * modules throw outside the webview.
 */
import { appDataDir } from "@tauri-apps/api/path";
import { copyFile, exists, mkdir, readDir, readFile, readTextFile, remove, writeFile } from "@tauri-apps/plugin-fs";
import type { PluginFs } from "../../kernel/plugins/installed";

/** Synchronous join on the separator the first part already uses (Tauri's own join is async). */
function joinSync(...parts: string[]): string {
  const sep = parts[0]?.includes("\\") ? "\\" : "/";
  return parts
    .filter((p) => p.length > 0)
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, "")))
    .join(sep);
}

export function createTauriPluginFs(): PluginFs {
  return {
    pluginsDir: async () => joinSync(await appDataDir(), "plugins"),
    join: joinSync,
    exists: (path) => exists(path),
    mkdir: (path) => mkdir(path, { recursive: true }),
    readDir: async (path) => (await readDir(path)).map((e) => ({ name: e.name, isDirectory: e.isDirectory })),
    readTextFile: (path) => readTextFile(path),
    readFile: (path) => readFile(path),
    writeFile: (path, bytes) => writeFile(path, bytes),
    copyFile: async (from, to) => void (await copyFile(from, to)),
    remove: (path) => remove(path, { recursive: true }),
  };
}
