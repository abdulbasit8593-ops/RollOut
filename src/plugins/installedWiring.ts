/**
 * App-side wiring of the installed-plugins service (Phase 8, K2/K15/K16):
 * the Tauri fs adapter inside the desktop app, null in the browser (the
 * Plugins card then says "Installed plugins need the desktop app"); the
 * blob-URL importer; per-plugin state in `broll-kernel` → `plugins`;
 * narration to the Terminal. Importing this module also installs the SDK
 * global (K9), so `globalThis.BCV` exists before any bundle could load.
 */
import { eventHub } from "../kernel/events/hub";
import { createInstalledPluginsService, docsEligible, type InstalledPluginsService } from "../kernel/plugins/installed";
import { createIdbPluginStatePersistence } from "../kernel/services/pluginStateIdb";
import { settingsService } from "../state/settingsWiring";
import { useApp } from "../state/appStore";
import { isTauri } from "../platform/platform";
import { term } from "./terminal/store";
import { pluginHost } from "./hostWiring";
import { configureInstalledDocsReader } from "./docs-hub/sources";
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

// the Docs Hub indexes an installed plugin's docs/ ONLY while it is enabled AND its CURRENT version is
// consented — an upgrade awaiting re-consent shows nothing (P8.3; review round, B2 — docsEligible is the one predicate)
configureInstalledDocsReader(async () =>
  Promise.all(
    installedPlugins
      .list()
      .filter(docsEligible)
      .map(async (p) => ({ id: p.id, title: p.manifest!.contributes.docs!.title, version: p.manifest!.version, pages: await installedPlugins.readDocs(p.id) })),
  ),
);
