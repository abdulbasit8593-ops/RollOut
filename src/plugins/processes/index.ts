/**
 * Activation of the Processes plugin: one tab, and the run.* subscription that
 * invalidates the view's cached registry snapshot — through ctx.events, so it
 * is disposed when the plugin deactivates (it used to live at module evaluation).
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { ProcessesView, invalidateRuns } from "./ProcessesView";

export const activate: Activate = (ctx) => {
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: ProcessesView });
  ctx.events.on("run.*", invalidateRuns);
  ctx.log.debug("Processes tab registered");
};

export { manifest };
