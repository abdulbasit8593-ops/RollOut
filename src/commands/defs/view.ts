/**
 * view.* / tool.* / help.* / terminal.* — camera, tool, overlays and the
 * Terminal. The camera bodies moved here from keymap.ts (Phase 2, D5) so the
 * keymap dispatches by name and the palette lists them.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { useApp } from "../../state/appStore";
import { canvasStore } from "../../state/canvasStore";
import { getRf } from "../../canvas/rfInstance";
import { useTerminal } from "../../terminal/terminalStore";
import { reg } from "../define";
import { KernelError } from "../../kernel/protocol/errors";
import { getTab, listTabs } from "../../kernel/registry/ui";

const openFlag = z.object({ open: z.boolean().optional().describe("force open (true) or closed (false); omit to toggle") });

export function fitAll(): void {
  getRf()?.fitView({ padding: 0.15, duration: 250 });
}

export function zoomToSelection(): void {
  const selected = canvasStore.getState().nodes.filter((n) => n.selected);
  if (selected.length === 0) return fitAll();
  getRf()?.fitView({ nodes: selected.map((n) => ({ id: n.id })), padding: 0.35, duration: 250 });
}

export function registerViewCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "view.set",
      title: "Show tab",
      description: "Switch the visible tab by id: canvas, docs (Documents), library, prompts, processes (runs, queue, cancel), settings — or a tab a plugin contributed (the registry decides; an unknown id is NOT_FOUND).",
      params: z.object({ view: z.string().describe("tab id (a registered tab: core or plugin)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ view }) => {
      if (!getTab(view)) throw new KernelError("NOT_FOUND", `No tab "${view}".`, `Registered tabs: ${listTabs().map((t) => t.id).join(", ")}.`);
      useApp.getState().setView(view);
    },
  );

  reg(
    bus,
    {
      name: "tool.set",
      title: "Select tool",
      description: "Choose the cursor tool: select (box-select, drag nodes) or hand (pan).",
      params: z.object({ tool: z.enum(["select", "hand"]).describe("tool id") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ tool }) => useApp.getState().setTool(tool),
  );

  reg(bus, { name: "view.fitAll", title: "Fit everything in view", description: "Zoom and pan so every node is visible.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => fitAll());

  reg(
    bus,
    { name: "view.zoomToSelection", title: "Zoom to selection", description: "Zoom to the selected nodes; fits everything when nothing is selected.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => zoomToSelection(),
  );

  reg(bus, { name: "view.zoomIn", title: "Zoom in", description: "Zoom the canvas in one step.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => {
    getRf()?.zoomIn({ duration: 150 });
  });

  reg(bus, { name: "view.zoomOut", title: "Zoom out", description: "Zoom the canvas out one step.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => {
    getRf()?.zoomOut({ duration: 150 });
  });

  reg(
    bus,
    {
      name: "view.zoomTo",
      title: "Zoom to 100%",
      description: "Set the zoom factor (1 = 100%).",
      params: z.object({ zoom: z.number().min(0.05).max(2.5).default(1).describe("zoom factor between 0.05 and 2.5") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ zoom }) => {
      getRf()?.zoomTo(zoom, { duration: 150 });
    },
  );

  reg(
    bus,
    { name: "help.toggleCheatsheet", title: "Keyboard shortcuts", description: "Show or hide the keyboard cheatsheet overlay (mounted inside a project).", params: openFlag, undo: "none", availableWhen: "projectOpen", agentVisible: false },
    ({ open }) => useApp.getState().toggleCheatsheet(open),
  );

  reg(
    bus,
    { name: "help.togglePalette", title: "Command palette", description: "Show or hide the Ctrl+K command palette.", params: openFlag, undo: "none", availableWhen: "always", agentVisible: false },
    ({ open }) => useApp.getState().togglePalette(open),
  );

  reg(
    bus,
    { name: "terminal.toggle", title: "Toggle Terminal", description: "Open or close the Terminal panel.", params: openFlag, undo: "none", availableWhen: "always", agentVisible: true },
    ({ open }) => {
      const t = useTerminal.getState();
      if (open === undefined) t.toggle();
      else t.setOpen(open);
    },
  );

  reg(
    bus,
    { name: "terminal.clear", title: "Clear Terminal", description: "Drop every Terminal entry (the kernel action log is kept).", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: true },
    () => useTerminal.getState().clear(),
  );
}
