/**
 * Activation of the Settings plugin: the (icon-only) tab, its two own sections
 * and three commands. The slices' sections (docs extras, shortcuts, library
 * hygiene) register themselves through the kernel service, not through here.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerSettingsPluginCommands } from "./commands";
import { SettingsView } from "./SettingsView";
import { PluginsCard } from "./PluginsCard";
import { ConsentOverlay } from "./ConsentOverlay";
import { DangerZone } from "./DangerZone";
import { ThemePicker } from "./ThemePicker";
import { AgentSection } from "./AgentSection";

export const activate: Activate = (ctx) => {
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, iconOnly: true, component: SettingsView });
  // FP1-1: the engine/provider section moved to the google-flow-nodes plugin — a money path travels with its provider
  ctx.settingsSections.add({ id: "plugins", title: "Plugins", order: 50, component: PluginsCard });
  ctx.settingsSections.add({ id: "agent", title: "Agent", order: 55, component: AgentSection }); // Phase 10: the MCP gateway panel
  ctx.settingsSections.add({ id: "theme", title: "Theme", order: 60, component: ThemePicker });
  ctx.settingsSections.add({ id: "danger-zone", title: "Danger zone", order: 90, component: DangerZone });
  ctx.ui.overlay("plugin-consent", ConsentOverlay); // the Phase 8 consent screen — mounted once at the shell
  registerSettingsPluginCommands(ctx);
  ctx.log.debug("Settings tab, 4 sections, the consent overlay and 3 commands registered");
};

export { manifest };
