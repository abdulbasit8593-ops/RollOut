/**
 * App-side wiring of the installed-plugins service (Phase 8, K2/K15/K16):
 * the Tauri fs adapter inside the desktop app, null in the browser (the
 * Plugins card then says "Installed plugins need the desktop app"); the
 * blob-URL importer; per-plugin state in `broll-kernel` → `plugins`;
 * narration to the Terminal. Importing this module also installs the SDK
 * global (K9), so `globalThis.BCV` exists before any bundle could load.
 */
import { eventHub } from "../kernel/events/hub";
import { createInstalledPluginsService, type InstalledPluginsService } from "../kernel/plugins/installed";
import { createIdbPluginStatePersistence } from "../kernel/services/pluginStateIdb";
import { settingsService } from "../state/settingsWiring";
import { useApp } from "../state/appStore";
import { isTauri } from "../platform/platform";
import { term } from "./terminal/store";
import { pluginHost } from "./hostWiring";
import { importBundleFromSource } from "./installed/blobImporter";
import { createTauriPluginFs } from "./installed/tauriFs";
import { installSdkGlobal } from "./sdkGlobal";

installSdkGlobal();

export const installedPlugins: InstalledPluginsService = createInstalledPluginsService({
  fs: isTauri ? createTauriPluginFs() : null,
  importBundle: importBundleFromSource,
  host: pluginHost,
  state: createIdbPluginStatePersistence(),
  hub: eventHub,
  log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
  toast: (msg, level) => useApp.getState().toast(level === "error" ? `⚠ ${msg}` : msg),
  settings: settingsService,
});

/** Boot step (K15): discover + register installed plugins AFTER the theme step, BEFORE activatePlugins. */
export async function discoverInstalledPlugins(): Promise<void> {
  await installedPlugins.discover();
}
