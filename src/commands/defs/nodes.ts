/**
 * Node-type queries — how an agent learns what a node is and what connects to
 * what (Phase 6, P6.5/H9). The answer is the manifests themselves: agent text,
 * the port tables (kernel-owned ports omitted), the data types, and the
 * connection rules in plain words. Read-only.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { describeNodeTypes } from "../../kernel/registry/nodeTypes";
import "../../canvas/nodeManifests"; // the six core manifests register at module evaluation
import { reg } from "../define";
import { NodeTypesDescriptionSchema } from "../schemas";

export function registerNodeCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "nodes.describe",
      risk: "read",
      title: "Describe node types",
      description:
        "Teach me the node types: for each one its purpose, how to fill its data, its input/output ports with data type and capacity, a generator's selectable models with their capabilities, plus the data types and the connection rules in plain words. Optional query = a case-insensitive substring on id, name, category or description (e.g. video). Call this before canvas.connect.",
      params: z.object({
        query: z.string().optional().describe("substring filter on id / name / category / description; omit for every node type"),
      }),
      result: NodeTypesDescriptionSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ query }) => describeNodeTypes(query),
  );
}
