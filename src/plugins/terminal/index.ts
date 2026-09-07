/**
 * Activation of the Terminal plugin: the drawer in the shell-bottom slot and
 * the eight commands. Nothing else — the service is always on (see manifest).
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerTerminalCommands } from "./commands";
import { TerminalPanel } from "./TerminalPanel";

export const activate: Activate = (ctx) => {
  ctx.panels.add({ id: "terminal", slot: "shell-bottom", component: TerminalPanel }); // FP3-2: a bottom drawer on every tab, above the shell bar
  registerTerminalCommands(ctx);
  ctx.log.debug("Terminal drawer and 8 commands registered");
};

export { manifest };
