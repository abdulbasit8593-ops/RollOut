/**
 * FP1-4 — the Navigator's commands (spec 4.5), all agent-visible (I18):
 * `nav.search` is a QUERY over the selector's precomputed haystacks (an agent
 * finds nodes by a prompt word the way a user types in the search box);
 * `nav.select` mirrors a tree click into the canvas selection (replace / add
 * / toggle — selection never snapshots, exactly as on the canvas);
 * `nav.focusNode` selects one node and glides the canvas to it through the
 * same `pendingFocus` door `view.revealNode` uses.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { buildNavigator, searchNavigator } from "../../navigator/selector";
import { NodeIdsSchema } from "../schemas";
import { reg } from "../define";

export function registerNavCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "nav.search",
      risk: "read",
      title: "Find nodes",
      description: "Find nodes on the open canvas the way the Navigator's search box does: every word must appear (any order, case-insensitive) in the node's display name, prompt, type, file name or note text. Returns the matching node ids in the Navigator's tree order (a generator, then its cards); an empty query matches nothing.",
      params: z.object({ query: z.string().describe("one or more words, e.g. 'sunset drone'") }),
      result: z.object({ nodeIds: z.array(z.string()) }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ query }) => {
      const s = canvasStore.getState();
      const model = buildNavigator(s.nodes as never, s.edges as never);
      const { matches } = searchNavigator(model, query);
      return { nodeIds: model.rows.filter((r) => matches.has(r.id)).map((r) => r.id) };
    },
  );

  reg(
    bus,
    {
      name: "nav.select",
      risk: "change",
      title: "Select nodes",
      description: "Change the canvas selection: replace it with these nodes (the Navigator's arrow keys), add them (a Shift-click range), or toggle each one (a Ctrl-click). Not undoable — selection never is. NOT_FOUND when an id is not on the open canvas.",
      params: z.object({ nodeIds: NodeIdsSchema, mode: z.enum(["replace", "add", "toggle"]).default("replace").describe("replace (arrow keys) · add (Shift-click range) · toggle (Ctrl-click)") }),
      result: z.object({ selected: z.array(z.string()).describe("the selection after the change, canvas order") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeIds, mode }) => {
      const s = canvasStore.getState();
      const have = new Set(s.nodes.map((n) => n.id));
      const missing = nodeIds.filter((id) => !have.has(id));
      if (missing.length) throw new KernelError("NOT_FOUND", `No node "${missing[0]}" on the open canvas.`, "nav.search / graph.get list the ids.");
      const ids = new Set(nodeIds);
      s.mutate(
        (d) => ({
          nodes: d.nodes.map((n) => {
            const next = mode === "replace" ? ids.has(n.id) : mode === "add" ? n.selected === true || ids.has(n.id) : ids.has(n.id) ? !n.selected : n.selected === true;
            return next === (n.selected === true) ? n : { ...n, selected: next };
          }),
          edges: mode === "replace" ? d.edges.map((e) => (e.selected ? { ...e, selected: false } : e)) : d.edges,
        }),
        { snapshot: false },
      );
      return { selected: canvasStore.getState().nodes.filter((n) => n.selected).map((n) => n.id) };
    },
  );

  reg(
    bus,
    {
      name: "nav.focusNode",
      risk: "change",
      title: "Focus a node",
      description: "Select this one node and glide the canvas to it (a Navigator click, or Enter on the focused row). NOT_FOUND when the id is not on the open canvas.",
      params: z.object({ nodeId: z.string().describe("a node id on the open canvas") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId }) => {
      if (!canvasStore.getState().nodes.some((n) => n.id === nodeId)) throw new KernelError("NOT_FOUND", `No node "${nodeId}" on the open canvas.`, "nav.search / graph.get list the ids.");
      // the same door as view.revealNode: the FlowCanvas "id" focus handler selects + centres and clears the stamp
      useApp.getState().setView("canvas");
      useApp.getState().setPendingFocus({ key: "id", value: nodeId });
    },
  );
}
