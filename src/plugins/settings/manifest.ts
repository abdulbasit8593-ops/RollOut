/**
 * The Settings plugin (Phase 7, P7.5.3): the Settings tab renders the
 * registered settings SECTIONS (a kernel service any slice may call), the
 * Plugins card (status + the auto-rendered form of every plugin's declared
 * settings, secrets masked) and the Danger zone (factory reset as a command;
 * secrets behind a separate confirm).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "settings",
  namespace: "settings",
  name: "Settings",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "settings", title: "Settings", order: 40, scope: "global", icon: "Settings" }],
    commands: ["settings.factoryReset", "settings.clearSecrets", "settings.listPlugins"],
    settingsSections: [
      { id: "flowpilot", title: "FlowPilot", order: 45 },
      { id: "plugins", title: "Plugins", order: 50 },
      { id: "theme", title: "Theme", order: 60 },
      { id: "danger-zone", title: "Danger zone", order: 90 },
    ],
    docs: { entry: "docs/index.md", title: "Settings" },
  },
};
