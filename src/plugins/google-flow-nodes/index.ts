/**
 * google-flow-nodes — the reference generation-provider plugin (FP1-1).
 * activate(): the provider + transport are registered by client.ts at module
 * evaluation (importing it here is what arms them); activation applies the
 * stored settings into the runtime config BEFORE any job can run, carries
 * over the legacy kernel.flow* values once (copy-if-absent; a legacy
 * testMode=false is deliberately NOT carried — SPEND is re-typed once), and
 * contributes the Settings section.
 */
import type { Activate, PluginContext } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import "./client"; // module-evaluation registration of the provider + transport
import "./nodes"; // …and the flow.imageGen / flow.videoGen node types (+ v6 aliases)
import { applyFlowSettings, carryOverLegacyFlowSettings, watchFlowSettings } from "./settings";
import { GoogleFlowSection } from "./GoogleFlowSection";

export { manifest };

let watching: (() => void) | null = null;

export const activate: Activate = async (ctx: PluginContext) => {
  await carryOverLegacyFlowSettings();
  applyFlowSettings();
  if (!watching) watching = watchFlowSettings();
  ctx.settingsSections.add({ id: "google-flow", title: "Google Flow", order: 45, component: GoogleFlowSection });
};
