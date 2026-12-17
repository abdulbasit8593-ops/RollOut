/**
 * FP1-4 — the left dock's commands (spec 4.5): which panel is open. UI
 * state, `undo: "none"`, agent-visible (I18) so an agent can open the
 * Navigator or the Library the way a user does. The panel ids come from the
 * `sidebarPanels` registry — an unknown id is NOT_FOUND naming the
 * registered ones.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { getSidebarPanel, listSidebarPanels } from "../../kernel/registry/ui";
import { useApp } from "../../state/appStore";
import { reg } from "../define";

const PanelOut = z.object({ panel: z.string().nullable().describe("the open panel id, null = collapsed") });

function requirePanel(id: string): void {
  if (!getSidebarPanel(id)) {
    const known = listSidebarPanels().map((p) => p.id);
    throw new KernelError("NOT_FOUND", `No sidebar panel "${id}".`, known.length ? `Registered: ${known.join(", ")}.` : "No sidebar panel is registered.");
  }
}

export function registerSidebarCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "sidebar.setPanel",
      risk: "change",
      title: "Open a sidebar panel",
      description: "Open this panel in the left dock (navigator, lines, library, or a plugin's). NOT_FOUND names the registered ids.",
      params: z.object({ id: z.string().describe("a registered sidebar panel id") }),
      result: PanelOut,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ id }) => {
      requirePanel(id);
      useApp.getState().setSidebarPanel(id);
      return { panel: id };
    },
  );

  reg(
    bus,
    {
      name: "sidebar.toggle",
      risk: "change",
      title: "Collapse / expand the sidebar",
      description: "Without an id: collapse the left dock, or expand it to the panel that was open last. With an id: open that panel, or collapse the dock when it is already the open one (the strip button's behaviour).",
      params: z.object({ id: z.string().optional().describe("a registered sidebar panel id; omit to collapse / expand") }),
      result: PanelOut,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ id }) => {
      const app = useApp.getState();
      // a remembered panel that is no longer registered (a plugin's, after disable) shows nothing — it counts as collapsed
      const open = app.sidebarPanel && getSidebarPanel(app.sidebarPanel) ? app.sidebarPanel : null;
      let next: string | null;
      if (id !== undefined) {
        requirePanel(id);
        next = open === id ? null : id;
      } else if (open) next = null;
      else {
        const first = listSidebarPanels()[0]?.id ?? null;
        next = getSidebarPanel(app.sidebarLast) ? app.sidebarLast : first;
      }
      app.setSidebarPanel(next);
      return { panel: next };
    },
  );
}
