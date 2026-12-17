/**
 * Themes as commands (Phase 7, P7.4): list the registered themes, apply one
 * (persisted as the kernel setting `theme`, announced as theme.changed).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { activeTheme, applyTheme, getTheme, listThemes } from "../../kernel/registry/themes";
import { settingsService } from "../../kernel/services/settings";
import { reg } from "../define";

export function registerThemeCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "theme.list",
      risk: "read",
      title: "List themes",
      description: "Every registered theme (built-in and plugin-contributed) and which one is active.",
      params: z.object({}),
      result: z.array(z.object({ id: z.string(), name: z.string(), pluginId: z.string(), active: z.boolean(), tokens: z.number().describe("how many tokens it overrides") })),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => listThemes().map((t) => ({ id: t.id, name: t.name, pluginId: t.pluginId, active: activeTheme() === t.id, tokens: Object.keys(t.tokens).length })),
  );

  reg(
    bus,
    {
      name: "theme.set",
      risk: "change",
      title: "Apply a theme",
      description: "Apply a registered theme to the whole app (its token map goes onto :root — edges, minimap and timeline repaint too) and remember it across restarts.",
      params: z.object({ id: z.string().describe("theme id, e.g. default or forest (theme.list)") }),
      result: z.object({ id: z.string(), name: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ id }, ctx) => {
      const t = getTheme(id);
      if (!t) throw new KernelError("NOT_FOUND", `No theme "${id}".`, `Registered: ${listThemes().map((x) => x.id).join(", ")}.`);
      applyTheme(id);
      await settingsService.set("kernel", "theme", id);
      ctx.emit("theme.changed", { id });
      return { id: t.id, name: t.name };
    },
  );
}
