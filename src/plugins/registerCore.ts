/**
 * The core plugins (Phase 7, P7.5): the tabs that ship with the app but are
 * plain plugins — registered here in dogfood order, activated by the host at
 * boot. `DISABLED_CORE_PLUGINS` is the code-level switch the gate asks for:
 * a listed plugin registers (Settings shows it as disabled) but never
 * activates, so its tab, commands and overlays are simply absent.
 */
import type { PluginManifest } from "../kernel/protocol/manifests";
import type { Activate } from "../kernel/plugins/context";
import type { PluginHost } from "../kernel/plugins/host";
import * as processes from "./processes";
import * as prompts from "./prompts";
import * as settings from "./settings";
import * as terminal from "./terminal";
import * as docsHub from "./docs-hub";
import * as studio from "./studio";
import * as library from "./library";
import * as googleFlowNodes from "./google-flow-nodes";
import * as pythonModels from "./python-models";
import * as sequenceNode from "./sequence-node";
import * as knowledge from "./knowledge";
import * as verify from "./verify";
import * as production from "./production";
import * as replay from "./replay";
import * as falProvider from "./fal-provider";

export interface CorePlugin {
  manifest: PluginManifest;
  activate: Activate;
}

/**
 * Converted in P7.5 order: processes → prompts → settings → terminal. FP1-1 adds the provider plugin last; FP1-6 the Library before it.
 * The harness plugins come last: knowledge → verify → production → replay — replay registers ITS provider after the existing one,
 * so the existing provider stays the active one (gen-kit uses the first registered).
 */
export const CORE_PLUGINS: CorePlugin[] = [processes, prompts, settings, terminal, docsHub, studio, library, googleFlowNodes, pythonModels, sequenceNode, knowledge, verify, production, replay, falProvider]; // PY-3: the local model nodes; the timeline under the canvas is the Studio's; the sequence card (2026-09-17)

export const DISABLED_CORE_PLUGINS = new Set<string>();

export function registerCorePlugins(host: PluginHost, plugins: CorePlugin[] = CORE_PLUGINS, disabled: Set<string> = DISABLED_CORE_PLUGINS): void {
  for (const p of plugins) host.register(p.manifest, p.activate, { trust: "core", origin: "bundled", enabled: !disabled.has(p.manifest.id) });
}
