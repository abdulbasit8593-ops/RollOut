/**
 * Queries — read-only commands agents use to look before they act.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { getEngineMode } from "../../gen/engine";
import { getFlowConfig } from "../../gen/flow/flowConfig";
import { SCHEMA_VERSION } from "../../types";
import { reg } from "../define";
import { compactGraph } from "../graphView";
import { CommandListSchema, CompactGraphSchema, SystemStatusSchema } from "../schemas";

export function registerQueryCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "graph.get",
      title: "Read the canvas",
      description: "The compact view of the open canvas: nodes with whitelisted data (prompts, statuses, models, names), edges as ids with kind/slot, the camera and the revision. Call this before acting on node ids.",
      params: z.object({}),
      result: CompactGraphSchema,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    () => {
      const s = canvasStore.getState();
      return compactGraph(s.nodes, s.edges, { canvasId: s.id, name: s.name, rev: s.rev, viewport: s.viewport });
    },
  );

  reg(
    bus,
    {
      name: "system.status",
      title: "Status",
      description: "A quick health snapshot: engine mode, test mode, busy counter, the visible tab, whether a project/canvas is open, and the command count.",
      params: z.object({}),
      result: SystemStatusSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const projectOpen = useProjects.getState().activeId !== null;
      return {
        engine: getEngineMode(),
        testMode: getFlowConfig().testMode,
        queuePending: useApp.getState().queuePending,
        view: useApp.getState().view,
        projectOpen,
        canvasOpen: projectOpen && canvasStore.getState().id !== null,
        commands: bus.listCommands({ agentVisible: true }).length,
        commandsTotal: bus.listCommands().length,
        schemaVersion: SCHEMA_VERSION,
      };
    },
  );

  reg(
    bus,
    {
      name: "commands.list",
      title: "List commands",
      description: "Every agent-visible command with its JSON-Schema parameters and result — the same descriptors the palette and the MCP gateway serve.",
      params: z.object({}),
      result: CommandListSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => bus.listCommands({ agentVisible: true }),
  );
}
