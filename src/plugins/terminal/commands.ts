/** The Terminal plugin's commands (toggle/clear moved here from view.ts; setChannel is new). */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { useTerminal } from "./store";

export function registerTerminalCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "toggle",
      title: "Toggle Terminal",
      description: "Open or close the Terminal panel.",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / closed (false); omit to flip") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const t = useTerminal.getState();
      if (open === undefined) t.toggle();
      else t.setOpen(open);
    },
  );

  ctx.commands.register(
    {
      name: "clear",
      title: "Clear Terminal",
      description: "Empty the Terminal log (the action log is separate).",
      params: z.object({}),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => useTerminal.getState().clear(),
  );

  ctx.commands.register(
    {
      name: "setChannel",
      title: "Terminal channel",
      description: "Show only the lines of one plugin (its id), the kernel and app lines (core), or everything (all). Lines are attributed by the pluginId the SDK stamps.",
      params: z.object({ channel: z.string().describe("all | core | <pluginId>") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ channel }) => useTerminal.getState().setChannel(channel),
  );
}
