/**
 * Activation of the Studio plugin (Phase 9): the project-scoped tab, eight
 * commands, and the pool feed — refreshed from `ctx.media.pool()` whenever
 * the kernel announces `studio.poolChanged` (generate a video on the canvas,
 * switch to Studio: it is already there) or a canvas opens. Studio itself
 * NEVER emits `studio.poolChanged` — that event is the kernel's.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerStudioCommands } from "./commands";
import { StudioView } from "./StudioView";
import { configureStudio, initStudio, loadSequences, useStudio } from "./store";

export const activate: Activate = (ctx) => {
  configureStudio(ctx);
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: StudioView });
  registerStudioCommands(ctx);
  useStudio.getState().refreshPool();
  ctx.events.on("studio.poolChanged", () => useStudio.getState().refreshPool());
  ctx.events.on("canvas.opened", () => {
    useStudio.getState().refreshPool();
    void loadSequences(); // a project switch lands here too (openCanvas) — the sequence list follows the project
  });
  void initStudio().catch((e) => ctx.log.warn("could not read broll-studio — sequences will load on the next open", e instanceof Error ? e.message : String(e)));
  ctx.log.debug("Studio tab, 8 commands, pool feed subscribed");
  return () => configureStudio(null);
};

export { manifest };
