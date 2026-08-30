/**
 * Activation of the Terminal plugin: the panel in the canvas-right slot and
 * the three commands. Nothing else — the service is always on (see manifest).
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerTerminalCommands } from "./commands";
import { TerminalPanel } from "./TerminalPanel";

export const activate: Activate = (ctx) => {
  ctx.panels.add({ id: "terminal", slot: "canvas-right", component: TerminalPanel });
  registerTerminalCommands(ctx);
  ctx.log.debug("Terminal panel and 3 commands registered");
};

export { manifest };
