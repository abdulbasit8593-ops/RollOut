/**
 * Activation of the Processes plugin: one tab, the run.* subscription that
 * invalidates the view's cached registry snapshot, and — since Phase 12 — the
 * durable-history feed: the tail loads on canvas.opened (deduped by projectId
 * inside loadHistoryTail — canvas switches fire it too, the Studio precedent)
 * and stays current live via run.finished. All through ctx.events, disposed on
 * deactivate. The money section (spendFeed) reloads on spend.changed and
 * run.finished while it is shown.
 */
import type { Activate } from "../../kernel/plugins/context";
import { runRegistry } from "../../kernel/runs/runRegistry";
import type { StoredRun } from "../../kernel/services/history";
import { manifest } from "./manifest";
import { ProcessesView, invalidateRuns } from "./ProcessesView";
import { appendFinished, loadHistoryTail } from "./historyTail";
import { scheduleSpendFeed, stopSpendFeed } from "./spendFeed";

export const activate: Activate = (ctx) => {
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: ProcessesView });
  ctx.events.on("run.*", invalidateRuns);
  ctx.events.on("canvas.opened", (e) => {
    void loadHistoryTail((e.ctx as { projectId?: string } | undefined)?.projectId);
  });
  ctx.events.on("spend.changed", scheduleSpendFeed);
  ctx.events.on("run.finished", (e) => {
    scheduleSpendFeed(); // a paid request's outcome line lands when its run ends
    const runId = (e.payload as { runId?: string }).runId;
    const v = runId ? runRegistry.getRun(runId) : undefined;
    if (!v) return;
    const { cancellable: _c, stalled: _s, ...rec } = v;
    appendFinished(rec as StoredRun);
  });
  ctx.log.debug("Activity tab registered (history tail follows the project)");
  return stopSpendFeed;
};

export { manifest };
