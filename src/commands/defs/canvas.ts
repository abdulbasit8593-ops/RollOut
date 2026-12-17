/**
 * canvas.* — the store doorways as commands. Bodies live where they always
 * did (canvasStore, controller, clipboard); handlers resolve ids, refuse
 * unknown ones, and call them.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { ingestFiles, importViaPicker } from "../../state/controller";
import { copySelection, hasClipboard, pasteGraph } from "../../canvas/clipboard";
import { getRf } from "../../canvas/rfInstance";
import { appendedPrompt } from "../../plugins/gen-kit/batchOps";
import { catalogKindOf, clampDuration } from "../../plugins/gen-kit/catalog";
import type { VideoModelId } from "../../types";
import { reg } from "../define";
import { verdictFor } from "../../canvas/edgeRules";
import { capacityConflicts } from "../../kernel/registry/nodeTypes";
import { mirrorNameToLibrary, renameNode } from "../../inspector/nodeEdits";
import { ClientPointSchema, DroppedFileSchema, GenParamsPatchSchema, NodeIdsSchema, PointSchema } from "../schemas";

const nodes = () => canvasStore.getState().nodes;

export function requireNode(id: string) {
  const n = nodes().find((x) => x.id === id);
  if (!n) throw new KernelError("NOT_FOUND", `No node "${id}" on the open canvas.`, "graph.get lists the node ids.");
  return n;
}

export function requireNodes(ids: string[]): void {
  const have = new Set(nodes().map((n) => n.id));
  const missing = ids.filter((id) => !have.has(id));
  if (missing.length) throw new KernelError("NOT_FOUND", `Unknown node id(s): ${missing.join(", ")}.`, "graph.get lists the node ids.");
}

/** A generator's model field takes a model of ITS kind: `model` an image model, `videoModel` a video model. An id the
 *  active catalog lists as the other kind is refused (a free picture model's id on a video generator would quote 0 for
 *  a paid request); an id the catalog does not list is left to the quote, which prices it as not known. */
export function requireModelKinds(patch: { model?: string; videoModel?: string }): void {
  for (const [field, kind] of [["model", "image"], ["videoModel", "video"]] as const) {
    const id = patch[field];
    if (id === undefined) continue;
    const is = catalogKindOf(id);
    if (is !== undefined && is !== kind) {
      throw new KernelError("BAD_PARAMS", `"${id}" is ${is === "image" ? "an image" : "a video"} model; ${field} takes ${kind === "image" ? "an image" : "a video"} model.`, `Pass ${kind === "image" ? "an image" : "a video"} model id (nodes.describe lists the provider's models of each kind).`);
    }
  }
}

/** The frame/ingredient commands act on the SELECTED video generators — say so instead of silently doing nothing. */
export function requireSelectedVideoGens(): void {
  if (!nodes().some((n) => n.type === "flow.videoGen" && n.selected)) {
    throw new KernelError("NO_SELECTION", "No video generator is selected.", "Select one or more video generators first (the frame goes to each of them), then retry.");
  }
}

export const screenCenter = () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
export const centerFlow = () => getRf()?.screenToFlowPosition(screenCenter()) ?? { x: 0, y: 0 };

/** Selection-only mutate (I12 exempt): make exactly these nodes the selection. */
const selectOnly = (ids: string[]) =>
  canvasStore.getState().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })), edges: d.edges }), { snapshot: false });

export function registerCanvasCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "canvas.ingestFiles",
      risk: "change",
      title: "Add files to the canvas",
      description: "Place media files on the canvas as asset cards; they are probed in the background. Use when you already have paths — humans drop files or use Import.",
      params: z.object({
        files: z.array(DroppedFileSchema).min(1).describe("files to add"),
        origin: PointSchema.optional().describe("grid centre in flow coordinates; default: the screen centre"),
      }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ files, origin }) => ingestFiles(files, origin ?? centerFlow()),
  );

  reg(
    bus,
    {
      name: "canvas.importViaPicker",
      risk: "change",
      title: "Import…",
      description: "Open the native file picker and add the chosen media to the canvas.",
      params: z.object({ originClient: ClientPointSchema.optional().describe("screen point the grid centres on; default: the screen centre") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: false,
    },
    async ({ originClient }) => {
      const rf = getRf();
      if (!rf) throw new KernelError("NO_CANVAS_VIEW", "The canvas is not mounted.", "Switch to the Canvas tab first.");
      await importViaPicker(originClient ?? screenCenter(), (p) => rf.screenToFlowPosition(p));
    },
  );

  reg(
    bus,
    {
      name: "canvas.addGenerator",
      risk: "change",
      title: "Add generator",
      description: "Add an image or video generator card.",
      params: z.object({
        kind: z.enum(["flow.imageGen", "flow.videoGen", "imageGen", "videoGen"]).describe("generator kind (the pre-v6 ids are accepted for old recipes and normalize)"),
        pos: PointSchema.optional().describe("flow position; default: the screen centre"),
      }),
      result: z.object({ nodeId: z.string().describe("the new node id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ kind, pos }) => ({ nodeId: canvasStore.getState().addGenNode(kind, pos ?? centerFlow()) }),
  );

  reg(
    bus,
    {
      name: "canvas.addTextNote",
      risk: "change",
      title: "Add text",
      description: "Place a text label (Excalidraw-style handwriting) on the canvas; it attaches to nothing. The label opens for typing at once; an empty one deletes itself when the typing ends.",
      params: z.object({ pos: PointSchema.optional().describe("flow position; default: the screen centre") }),
      result: z.object({ nodeId: z.string().describe("the new node id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ pos }) => {
      const nodeId = canvasStore.getState().addTextNode(pos ?? centerFlow());
      useApp.getState().setFocusPrompt(nodeId); // the label's live body takes the focus (nodeLive makes it live as edited)
      return { nodeId };
    },
  );

  reg(
    bus,
    {
      name: "canvas.deleteSelection",
      risk: "change",
      title: "Delete selection",
      description: "Delete the selected nodes and edges.",
      params: z.object({}),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: false,
    },
    () => canvasStore.getState().deleteSelected(),
  );

  reg(
    bus,
    {
      name: "canvas.deleteNodes",
      risk: "change",
      title: "Delete nodes",
      description: "Delete the given nodes and every edge touching them.",
      params: z.object({ nodeIds: NodeIdsSchema }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ nodeIds }) => {
      requireNodes(nodeIds);
      // exactly these nodes and their edges — the selection and other selected edges are left alone (the old card ✕ body)
      const doomed = new Set(nodeIds);
      canvasStore.getState().mutate((d) => ({
        nodes: d.nodes.filter((n) => !doomed.has(n.id)),
        edges: d.edges.filter((e) => !doomed.has(e.source) && !doomed.has(e.target)),
      }));
    },
  );

  reg(
    bus,
    {
      name: "canvas.duplicateSelection",
      risk: "change",
      title: "Duplicate selection",
      description: "Clone the selected nodes (and the edges between them) 28 px down-right.",
      params: z.object({ nodeIds: NodeIdsSchema.optional().describe("select these first; default: the current selection") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ nodeIds }) => {
      if (nodeIds) {
        requireNodes(nodeIds);
        selectOnly(nodeIds);
      }
      canvasStore.getState().duplicateSelected();
    },
  );

  reg(
    bus,
    { name: "canvas.selectAll", risk: "change", title: "Select all", description: "Select every node and edge.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => canvasStore.getState().selectAll(),
  );

  reg(
    bus,
    { name: "canvas.clearSelection", risk: "change", title: "Clear selection", description: "Deselect every node and edge.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => canvasStore.getState().clearSelection(),
  );

  reg(
    bus,
    {
      name: "canvas.undo",
      risk: "change",
      title: "Undo",
      description: "Undo the most recent snapshot on this canvas (last-in-first-out).",
      params: z.object({}),
      result: z.object({ applied: z.boolean().describe("false when there was nothing to undo") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    () => {
      const before = canvasStore.getState().past.length;
      canvasStore.getState().undo();
      return { applied: before > 0 };
    },
  );

  reg(
    bus,
    {
      name: "canvas.redo",
      risk: "change",
      title: "Redo",
      description: "Redo the most recently undone snapshot.",
      params: z.object({}),
      result: z.object({ applied: z.boolean().describe("false when there was nothing to redo") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    () => {
      const before = canvasStore.getState().future.length;
      canvasStore.getState().redo();
      return { applied: before > 0 };
    },
  );

  reg(
    bus,
    {
      name: "canvas.connect",
      risk: "change",
      title: "Connect",
      description: "Draw an edge between two handles. The registry's wiring rules decide (nodes.describe lists every port and rule); an illegal pair or a duplicate is REJECTED with the reason.",
      params: z.object({
        source: z.string().describe("source node id"),
        target: z.string().describe("target node id"),
        sourceHandle: z.string().nullable().default(null).describe("source handle id (out, or note-out for a text note); omit to use the type's output port"),
        targetHandle: z.string().nullable().default(null).describe("target handle id: ref, frameFirst, frameLast, or note (a text note always docks at note); kernel-owned in/out ports are refused"),
      }),
      result: z.object({ edgeId: z.string().describe("the new edge id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    (p) => {
      requireNode(p.source);
      requireNode(p.target);
      const s = canvasStore.getState();
      const v = verdictFor(p, s.nodes);
      if (!v.valid) throw new KernelError("REJECTED", `Not allowed: ${v.reason}.`, "nodes.describe lists every port with its data type, capacity and the connection rules.");
      const probe = { id: "", source: p.source, target: p.target, targetHandle: v.targetHandle ?? p.targetHandle, data: { kind: v.kind, slot: v.slot } };
      if (capacityConflicts(probe, s.edges, s.nodes.find((n) => n.id === p.target)?.type).duplicate) {
        throw new KernelError("REJECTED", "Already wired: that source is connected to that port.", "graph.get lists the edges; canvas.deleteEdge removes one.");
      }
      const before = s.edges.length;
      s.onConnect(p);
      const after = canvasStore.getState().edges;
      if (after.length === before) throw new KernelError("REJECTED", "That connection is not allowed.", "nodes.describe lists every port and the connection rules.");
      return { edgeId: after[after.length - 1].id };
    },
  );

  reg(
    bus,
    {
      name: "canvas.deleteEdge",
      risk: "change",
      title: "Delete connection",
      description: "Remove one edge by id.",
      params: z.object({ edgeId: z.string().describe("edge id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ edgeId }) => {
      if (!canvasStore.getState().edges.some((e) => e.id === edgeId)) {
        throw new KernelError("NOT_FOUND", `No edge "${edgeId}" on the open canvas.`, "graph.get lists the edge ids.");
      }
      canvasStore.getState().mutate((d) => ({ nodes: d.nodes, edges: d.edges.filter((e) => e.id !== edgeId) }));
    },
  );

  // 2026-09-16 (Figma's arrows): nudge the selection; presses within 600 ms share one undo step, like a drag
  let lastNudgeAt = 0;
  reg(
    bus,
    {
      name: "canvas.nudgeSelection",
      risk: "change",
      title: "Nudge the selection",
      description: "Move every selected node by (dx, dy) flow pixels — the arrow keys (1 px; Shift = 10 px). Presses within 600 ms of each other share one undo step.",
      params: z.object({ dx: z.number().default(0), dy: z.number().default(0) }),
      result: z.object({ moved: z.number() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ dx, dy }) => {
      const cs = canvasStore.getState();
      const ids = new Set(cs.nodes.filter((n) => n.selected).map((n) => n.id));
      if (ids.size === 0 || (dx === 0 && dy === 0)) return { moved: 0 };
      const now = Date.now();
      const fresh = now - lastNudgeAt > 600;
      lastNudgeAt = now;
      cs.mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => (ids.has(n.id) ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)) }), { snapshot: fresh });
      return { moved: ids.size };
    },
  );

  reg(
    bus,
    {
      name: "canvas.copySelection",
      risk: "change",
      title: "Copy",
      description: "Copy the selection to the in-app clipboard. scope: nodes = exactly the selected nodes (default); upstream = plus every input they depend on (references, frames, the generator behind a result card — 'copy with workflow'); upstream+results = plus the result cards those nodes made. The whole connected workflow is captured alongside for the paste menu. Bytes are never copied — pasted cards share their media.",
      params: z.object({ scope: z.enum(["nodes", "upstream", "upstream+results"]).default("nodes").describe("what travels with the selection") }),
      result: z.object({ copied: z.number().describe("nodes in the scoped reading"), workflow: z.number().describe("nodes in the whole-workflow reading") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ scope }) => copySelection(scope),
  );

  reg(
    bus,
    {
      name: "canvas.pasteGraph",
      risk: "change",
      title: "Paste",
      description: "Paste the copied selection or its whole workflow at a flow position, with fresh ids. Returns the new node and edge ids in the copied order (the clipboard survives a canvas switch, so this is how a card travels between canvases).",
      params: z.object({
        which: z.enum(["selection", "workflow"]).default("selection").describe("which reading of the clipboard"),
        at: PointSchema.optional().describe("top-left of the pasted group; default: the screen centre"),
      }),
      result: z.object({ nodeIds: z.array(z.string()).describe("the pasted cards' new ids"), edgeIds: z.array(z.string()).describe("the pasted edges' new ids") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ which, at }) => {
      if (!hasClipboard()) throw new KernelError("EMPTY_CLIPBOARD", "Nothing has been copied yet.", "Run canvas.copySelection first.");
      return pasteGraph(which, at ?? centerFlow());
    },
  );

  reg(
    bus,
    {
      name: "canvas.setNodeParams",
      risk: "change",
      title: "Set node settings",
      description: "Change generator settings (model, aspect, batch, video model, mode, duration), a text label's text or a card's name — NOT the prompt: a generator's prompt is canvas.commitPrompt. A changed label text is ONE undo step (the label commits once per typing pause); the settings are not undoable — matches the settings pills.",
      params: z.object({ nodeIds: NodeIdsSchema, patch: GenParamsPatchSchema }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeIds, patch }) => {
      requireNodes(nodeIds);
      requireModelKinds(patch); // a model of the other kind never lands on a generator (the quote must price what is sent)
      // a note's text is content (F1): one snapshot when it actually changes on some node; the settings pills never snapshot
      if (patch.text !== undefined && nodeIds.some((id) => (nodes().find((n) => n.id === id)?.data as { text?: unknown } | undefined)?.text !== patch.text)) {
        canvasStore.getState().snapshot();
      }
      for (const id of nodeIds) {
        let p: Record<string, unknown> = patch;
        // the UI pills clamp the clip length to what the model allows; the command must too (the wire sends it verbatim)
        if (patch.durationSec !== undefined) {
          const cur = nodes().find((n) => n.id === id)?.data as { videoModel?: VideoModelId } | undefined;
          const model = patch.videoModel ?? cur?.videoModel;
          if (model) p = { ...patch, durationSec: clampDuration(model, patch.durationSec) };
        }
        canvasStore.getState().updateNodeData(id, p);
      }
    },
  );

  reg(
    bus,
    {
      name: "canvas.commitPrompt",
      risk: "change",
      title: "Set prompt",
      description: "Replace a generator's prompt (one undo step when it actually changed).",
      params: z.object({ nodeId: z.string().describe("generator id"), prompt: z.string().describe("the new prompt") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeId, prompt }) => {
      requireNode(nodeId);
      canvasStore.getState().commitPrompt(nodeId, prompt);
    },
  );

  reg(
    bus,
    {
      name: "canvas.renameNode",
      risk: "change",
      title: "Rename card",
      description: "Rename a card; its Library twin (libraryItemId) is renamed too. The same body as node.rename (one undo step when it changed) — prefer node.rename, which also clears an override.",
      params: z.object({ nodeId: z.string().describe("node id"), name: z.string().min(1).describe("new name") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId, name }) => {
      const r = renameNode(nodeId, name);
      if (r.changed && r.name) await mirrorNameToLibrary(nodeId, r.name);
    },
  );

  reg(
    bus,
    {
      name: "canvas.appendPrompts",
      risk: "change",
      title: "Append to prompts",
      description: "Append text to the end of every listed generator's prompt (one undo step).",
      params: z.object({ genIds: NodeIdsSchema, text: z.string().min(1).describe("text to append") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ genIds, text }) => {
      requireNodes(genIds);
      canvasStore.getState().snapshot();
      for (const id of genIds) {
        const cur = (nodes().find((n) => n.id === id)?.data as { prompt?: string })?.prompt ?? "";
        canvasStore.getState().updateNodeData(id, { prompt: appendedPrompt(cur, text.trim()) });
      }
    },
  );
}
