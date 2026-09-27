/**
 * Activation of the Studio plugin (Phase 9 → FP2-4): the project-scoped tab
 * (the timeline editor with its preview), the Phase 9 sequence commands, the
 * timeline's commands, the CapCut keymap (rebindable through ctx.keys), the
 * "studio" undo provider (Ctrl+Z on the Studio tab), and the pool feed —
 * refreshed from `ctx.media.pool()` whenever the kernel announces
 * `studio.poolChanged` (a canvas switch announces it too). Studio itself
 * NEVER emits `studio.poolChanged` — that event is the kernel's. A canvas
 * open reloads the sequences only when the project changed, and sweeps the
 * stale card sequences once per canvas per session (openFeed.ts, C7).
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerStudioCommands } from "./commands";
import { registerTimelineCommands } from "./timeline/commands";
import { registerLayoutCommands } from "./layout/commands";
import { CANVAS_TIMELINE_KEY, TIMELINE_KEYS } from "./timeline/keys";
import { perf } from "../../debug/perf";
import { armLinkedCompoundSync, armSubCompositionSync, armTimelineHistory, pauseTransport } from "./timeline/store";
import { StudioView } from "./StudioView";
import { armTimelineSurfaces } from "./timeline/surfaces";
import { CanvasTimelinePanel } from "./CanvasTimelinePanel";
import { cleanupStaleCardSequences, configureStudio, initStudio, loadSequences, useStudio } from "./store";
import { browserIdleSlice, createSequenceFeed } from "./openFeed";
import { canvasStore } from "../../state/canvasStore";

/** the canvas tab: the core's own view id (the strip lives on it; its Ctrl+R row goes on that tab's key root) */
const CANVAS_TAB = "canvas";

export const activate: Activate = (ctx) => {
  configureStudio(ctx);
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: StudioView });
  ctx.panels.add({ id: "canvas-timeline", slot: "canvas-bottom", component: CanvasTimelinePanel }); // 2026-09-17: the timeline under the canvas
  registerStudioCommands(ctx);
  registerTimelineCommands(ctx);
  registerLayoutCommands(ctx); // the dock layout: presets, splits, swaps (2026-09-13)
  ctx.keys.register([...TIMELINE_KEYS, CANVAS_TIMELINE_KEY].map(({ id, label, def }) => ({ id, label, def })));
  const disarmHistory = armTimelineHistory();
  const disarmSurfaces = armTimelineSurfaces(ctx.surfaces, tab.id, CANVAS_TAB); // the key router: the timeline keys where the user clicked last, Ctrl+Z undoes the timeline, Ctrl+R on the canvas tab
  const disarmLinks = armLinkedCompoundSync(); // 2026-09-17: compounds made from canvas sequences follow them
  const disarmSubs = armSubCompositionSync(); // 2026-09-20: an opened compound clip writes back into its clip
  const refreshPool = () => {
    const t0 = performance.now();
    useStudio.getState().refreshPool();
    perf.span("studio.refreshPool", performance.now() - t0);
  };
  refreshPool();
  ctx.events.on("studio.poolChanged", refreshPool); // a canvas switch announces it too (the canvas index)
  // C7: the sequence list follows the PROJECT (not every open); the stale card sequences go once per canvas per session, when idle
  const feed = createSequenceFeed({
    loadSequences,
    cleanup: cleanupStaleCardSequences,
    openCanvasId: () => canvasStore.getState().id,
    idle: browserIdleSlice,
    info: (m) => ctx.log.info(m),
    warn: (m, d) => ctx.log.warn(m, d),
  });
  ctx.events.on("canvas.opened", (e) => {
    const canvasId = (e.payload as { canvasId?: unknown } | undefined)?.canvasId;
    if (typeof canvasId === "string") feed.canvasOpened(canvasId, (e.ctx as { projectId?: string } | undefined)?.projectId);
  });
  void initStudio().catch((e) => ctx.log.warn("could not read broll-studio — sequences will load on the next open", e instanceof Error ? e.message : String(e)));
  ctx.log.debug(`Studio tab, ${manifest.contributes.commands!.length} commands, ${TIMELINE_KEYS.length + 1} keys, pool feed subscribed`);
  return () => {
    disarmHistory();
    disarmSurfaces();
    disarmLinks();
    disarmSubs();
    pauseTransport();
    configureStudio(null);
  };
};

export { manifest };
