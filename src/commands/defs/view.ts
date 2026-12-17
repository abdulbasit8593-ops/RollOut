/**
 * view.* / tool.* / help.* / (terminal.* moved to the Terminal plugin in Phase 7) — camera, tool, overlays and the
 * Terminal. The camera bodies moved here from keymap.ts (Phase 2, D5) so the
 * keymap dispatches by name and the palette lists them.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { useApp } from "../../state/appStore";
import { canvasStore } from "../../state/canvasStore";
import { getRf } from "../../canvas/rfInstance";
import { reg } from "../define";
import { KernelError } from "../../kernel/protocol/errors";
import { getTab, listTabs } from "../../kernel/registry/ui";
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, clampZoom } from "../../canvas/gestures";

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
      risk: "change",
      title: "Show tab",
      description: "Switch the visible tab by id: canvas, docs (Brief), library, prompts, processes (runs, queue, cancel), settings — or a tab a plugin contributed (the registry decides; an unknown id is NOT_FOUND).",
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
      name: "view.revealNode",
      risk: "change",
      title: "Reveal a card on the canvas",
      description: "Switch to the Canvas tab and center + select the node with this id (Studio pool entries, run records and clickable Terminal lines all point at cards this way). NOT_FOUND when the id is not on the open canvas.",
      params: z.object({ nodeId: z.string().describe("a node id on the OPEN canvas (e.g. a media pool entry's nodeId)") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId }) => {
      if (!canvasStore.getState().nodes.some((n) => n.id === nodeId)) {
        throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "pendingFocus works on the OPEN canvas — switch canvases first (workspace.switchCanvas).");
      }
      // view FIRST, focus SECOND — the FlowCanvas "id" handler self-clears with a toast when the node
      // is missing on the CURRENT canvas, so the focus stamp must land after the view is settled (Phase 9, L4)
      useApp.getState().setView("canvas");
      useApp.getState().setPendingFocus({ key: "id", value: nodeId });
    },
  );

  reg(
    bus,
    {
      name: "tool.set",
      risk: "change",
      title: "Select tool",
      description: "Choose the cursor tool: select (box-select, drag nodes), hand (pan), zoom, or text (a click places a text label).",
      params: z.object({ tool: z.enum(["select", "hand", "zoom", "text"]).describe("tool id: select (box-select, drag nodes), hand (pan), zoom (click = in, Alt + click = out, drag = zoom to the box), text (click = place a text label)") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ tool }) => useApp.getState().setTool(tool),
  );

  reg(bus, { name: "view.fitAll", risk: "change", title: "Fit everything in view", description: "Zoom and pan so every node is visible.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => fitAll());

  reg(
    bus,
    { name: "view.zoomToSelection", risk: "change", title: "Zoom to selection", description: "Zoom to the selected nodes; fits everything when nothing is selected.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => zoomToSelection(),
  );

  reg(bus, { name: "view.zoomIn", risk: "change", title: "Zoom in", description: "Zoom the canvas in one step.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => {
    getRf()?.zoomIn({ duration: 150 });
  });

  reg(bus, { name: "view.zoomOut", risk: "change", title: "Zoom out", description: "Zoom the canvas out one step.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => {
    getRf()?.zoomOut({ duration: 150 });
  });

  reg(
    bus,
    {
      name: "view.zoomTo",
      risk: "change",
      title: "Zoom to 100%",
      description: "Set the zoom factor (1 = 100%).",
      params: z.object({ zoom: z.number().min(MIN_ZOOM).max(MAX_ZOOM).default(1).describe(`zoom factor between ${MIN_ZOOM} and ${MAX_ZOOM}`) }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ zoom }) => {
      getRf()?.zoomTo(zoom, { duration: 150 });
    },
  );

  // 2026-09-16 (Figma's zoom tool): zoom about a flow point, or fit a flow rectangle — the overlay's two gestures, agent-reachable
  reg(
    bus,
    {
      name: "view.zoomAt",
      risk: "change",
      title: "Zoom about a point",
      description: "Multiply the zoom by a factor keeping the flow point (x, y) where it is on screen — the zoom tool's click (factor 2) and Alt + click (0.5).",
      params: z.object({
        factor: z.number().min(0.05).max(20).default(ZOOM_STEP).describe("multiplier, e.g. 2 = twice as close, 0.5 = twice as far"),
        x: z.number().describe("flow x to keep still"),
        y: z.number().describe("flow y to keep still"),
      }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ factor, x, y }) => {
      const rf = getRf();
      if (!rf) return;
      const vp = rf.getViewport();
      const k = clampZoom(vp.zoom * factor);
      const sx = x * vp.zoom + vp.x; // where the point is on screen now
      const sy = y * vp.zoom + vp.y;
      void rf.setViewport({ zoom: k, x: sx - x * k, y: sy - y * k }, { duration: 220 });
    },
  );

  reg(
    bus,
    {
      name: "view.zoomToRect",
      risk: "change",
      title: "Zoom to a rectangle",
      description: "Fit a rectangle in flow coordinates into the view — the zoom tool's drag.",
      params: z.object({ x: z.number(), y: z.number(), width: z.number().min(1), height: z.number().min(1) }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ x, y, width, height }) => {
      void getRf()?.fitBounds({ x, y, width, height }, { duration: 250, padding: 0.05 });
    },
  );

  reg(
    bus,
    {
      name: "view.focusWorkflow",
      risk: "change",
      title: "Focus the workflow",
      description: "Close every panel (the left dock, the Inspector and its side panels, the Terminal, the fullscreen viewer, the palette and the cheat sheet) and zoom out so the whole workflow is visible. Ctrl+Space.",
      params: z.object({}),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    () => {
      const app = useApp.getState();
      app.setSidebarPanel(null);
      app.setInspectorOpen(false);
      app.setFullscreen(null);
      app.toggleCheatsheet(false);
      app.togglePalette(false);
      if (bus.getSpec("terminal.toggle")) void bus.dispatch("terminal.toggle", { open: false }); // the Terminal is a plugin: no plugin, nothing to close
      // fit AFTER the panels have left the layout — the canvas is wider by then
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(fitAll));
      else fitAll();
    },
  );

  reg(
    bus,
    { name: "help.toggleCheatsheet", risk: "change", title: "Keyboard shortcuts", description: "Show or hide the keyboard cheatsheet overlay (mounted inside a project).", params: openFlag, undo: "none", availableWhen: "projectOpen", agentVisible: false },
    ({ open }) => useApp.getState().toggleCheatsheet(open),
  );

  reg(
    bus,
    { name: "help.togglePalette", risk: "change", title: "Command palette", description: "Show or hide the Ctrl+K command palette.", params: openFlag, undo: "none", availableWhen: "always", agentVisible: false },
    ({ open }) => useApp.getState().togglePalette(open),
  );

}
