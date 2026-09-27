/**
 * Activation of the Terminal plugin: the drawer in the shell-bottom slot, its
 * key surface (`terminal.drawer`, the drawer's root) and the eight commands.
 * Nothing else — the service is always on (see manifest).
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerTerminalCommands } from "./commands";
import { TerminalPanel } from "./TerminalPanel";

/** the drawer's key surface: its root carries data-surface="terminal.drawer" */
export const DRAWER_SURFACE = "terminal.drawer";

export const activate: Activate = (ctx) => {
  ctx.panels.add({ id: "terminal", slot: "shell-bottom", component: TerminalPanel }); // FP3-2: a bottom drawer on every tab, above the shell bar
  // the drawer is a key surface of its own with no keys: it extends the tab root (never the canvas), so after a click in
  // the Terminal, Delete / arrows / F never reach the cards; Ctrl+Z still undoes the tab's history
  ctx.surfaces.register({ id: DRAWER_SURFACE, label: "Terminal", bindings: [] });
  registerTerminalCommands(ctx);
  ctx.log.debug("Terminal drawer and 8 commands registered");
};

export { manifest };
