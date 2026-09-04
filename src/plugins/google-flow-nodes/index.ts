/**
 * google-flow-nodes — the reference generation-provider plugin (FP1-1).
 * activate(): arms the provider + transport + runtime seam and the two
 * flow.* node types (review M2: everything registers here and is DISPOSED on
 * deactivate — a disabled provider must not provide; its generators become
 * I20 placeholders), applies the stored settings into the runtime config
 * BEFORE any job can run, carries the legacy kernel.flow* values over once
 * (copy-if-absent; a legacy testMode=false is deliberately NOT carried —
 * SPEND is re-typed once), and contributes the Settings section.
 */
import type { Activate, Deactivate, PluginContext } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { armGoogleFlowProvider } from "./client";
import { armGoogleFlowNodeTypes } from "./nodes";
import { applyFlowSettings, carryOverLegacyFlowSettings, watchFlowSettings } from "./settings";
import { GoogleFlowSection } from "./GoogleFlowSection";

export { manifest };

export const activate: Activate = async (ctx: PluginContext): Promise<Deactivate> => {
  const disposeProvider = armGoogleFlowProvider();
  const disposeNodeTypes = armGoogleFlowNodeTypes();
  await carryOverLegacyFlowSettings();
  applyFlowSettings();
  const unwatch = watchFlowSettings();
  ctx.settingsSections.add({ id: "google-flow", title: "Generation engine", order: 45, component: GoogleFlowSection });
  return () => {
    unwatch();
    disposeNodeTypes();
    disposeProvider();
  };
};
