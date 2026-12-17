/**
 * Queries — read-only commands agents use to look before they act.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { getEngineMode } from "../../plugins/gen-kit/engine";
import { providerRuntime } from "../../plugins/gen-kit/runtime";
import { SCHEMA_VERSION } from "../../types";
import { reg } from "../define";
import { compactGraph } from "../graphView";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { CommandListSchema, CompactGraphSchema, KernelSnapshotSchema, SystemStatusSchema } from "../schemas";
import { kernel } from "../kernelWiring";

export function registerQueryCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "graph.get",
      title: "Read the canvas",
      description: "The compact view of the open canvas: nodes with whitelisted data (prompts, models, names) plus each node's DERIVED status (queued / running / done / failed / cancelled / interrupted / idle), its lastRun outcome and, on media cards, mediaReady, edges as ids with kind/slot, the camera and the revision. A canvas drawn from a plan carries derivedFrom { planId, section, builtAt }: commands that add or remove cards or arrows are refused there (change the plan instead). Call this before acting on node ids.",
      params: z.object({}),
      result: CompactGraphSchema,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    () => {
      const s = canvasStore.getState();
      return compactGraph(s.nodes, s.edges, { canvasId: s.id, name: s.name, rev: s.rev, viewport: s.viewport, ...(s.derivedFrom ? { derivedFrom: s.derivedFrom } : {}) }, runRegistry);
    },
  );

  reg(
    bus,
    {
      name: "system.status",
      risk: "read",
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
        testMode: providerRuntime().testMode(),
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
      name: "system.snapshot",
      title: "Snapshot",
      description: "The one JSON to orient on: project, the open canvas graph (or null), active runs with status/progress/cancellable, engine mode, test mode, queue slots, ingest depth, the busy counter and the schema version.",
      params: z.object({}),
      result: KernelSnapshotSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    () => kernel.getSnapshot(),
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
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    () => bus.listCommands({ agentVisible: true }),
  );
}
