/**
 * workspace.* — canvas lifecycle inside the open project. Bodies live in
 * state/controller.ts.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { createCanvas, cycleCanvas, deleteActiveCanvas, duplicateActiveCanvas, jumpToCanvas, renameActiveCanvas, switchToCanvas } from "../../state/controller";
import { reg } from "../define";
import { WorkspaceListSchema } from "../schemas";

const canvasIdResult = z.object({ canvasId: z.string().nullable().describe("the canvas now open") });

export function registerWorkspaceCommands(bus: CommandBus): void {
  reg(
    bus,
    { name: "workspace.createCanvas", title: "New canvas", description: "Create an empty canvas in the open project and switch to it.", params: z.object({}), result: canvasIdResult, undo: "none", availableWhen: "projectOpen", agentVisible: true },
    async () => {
      await createCanvas();
      return { canvasId: canvasStore.getState().id };
    },
  );

  reg(
    bus,
    {
      name: "workspace.switchCanvas",
      title: "Switch canvas",
      description: "Open another canvas of this project (the current one autosaves first). Undo history does not carry across canvases.",
      params: z.object({ canvasId: z.string().describe("a canvas id from workspace.list") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ canvasId }) => {
      if (!useApp.getState().canvases.some((c) => c.id === canvasId)) {
        throw new KernelError("NOT_FOUND", `No canvas "${canvasId}" in the open project.`, "workspace.list shows the canvases of this project.");
      }
      await switchToCanvas(canvasId);
    },
  );

  reg(
    bus,
    { name: "workspace.duplicateCanvas", title: "Duplicate canvas", description: "Copy the open canvas (nodes, edges, viewport) into a new canvas right after it and open the copy.", params: z.object({}), result: canvasIdResult, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    async () => {
      await duplicateActiveCanvas();
      return { canvasId: canvasStore.getState().id };
    },
  );

  reg(
    bus,
    {
      name: "workspace.deleteCanvas",
      title: "Delete canvas",
      description:
        "Delete the open canvas. mode safe: first move its nodes and edges onto the neighbouring canvas of this project and re-file its Library clips there (refused when the project has only this canvas). mode purge: delete it together with its Library items. Destructive and NOT undoable — the neighbour is edited in storage while closed, and opening a canvas clears undo history.",
      params: z.object({ mode: z.enum(["safe", "purge"]).default("purge").describe("safe moves the nodes to a neighbour first; purge deletes everything") }),
      result: canvasIdResult,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ mode }, ctx) => {
      const app = useApp.getState();
      const before = app.activeId;
      if (mode === "safe" && app.canvases.length < 2) {
        throw new KernelError(
          "SINGLE_CANVAS",
          "This is the only canvas in the project; safe delete has nowhere to move its nodes.",
          'Use mode "purge" to delete it anyway (its Library items go too), or create another canvas first.',
        );
      }
      let targetId: string | null = null;
      if (mode === "safe") {
        const ids = app.canvases.map((c) => c.id);
        const pos = ids.indexOf(before ?? "");
        const siblings = ids.filter((x) => x !== before);
        targetId = siblings[Math.max(0, pos - 1)] ?? siblings[0] ?? null;
      }
      await deleteActiveCanvas(mode);
      if (targetId) ctx.emit("canvas.changed", { canvasId: targetId, reason: "safe-delete merged nodes into it" });
      const canvasId = canvasStore.getState().id;
      ctx.emit("canvas.opened", { canvasId });
      return { canvasId };
    },
  );

  reg(
    bus,
    {
      name: "workspace.renameCanvas",
      title: "Rename canvas",
      description: "Rename the open canvas (saved immediately; not undoable).",
      params: z.object({ name: z.string().trim().min(1).max(200).describe("new name") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ name }) => renameActiveCanvas(name),
  );

  reg(
    bus,
    {
      name: "workspace.jumpToCanvas",
      title: "Jump to canvas N",
      description: "Open the N-th canvas of the tab strip (1-based).",
      params: z.object({ index: z.number().int().min(1).describe("1-based tab position") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ index }) => {
      const list = useApp.getState().canvases;
      if (index > list.length) throw new KernelError("NOT_FOUND", `There is no canvas ${index}; the project has ${list.length}.`, "workspace.list shows the tab order.");
      await jumpToCanvas(index);
    },
  );

  reg(
    bus,
    {
      name: "workspace.cycleCanvas",
      title: "Next / previous canvas",
      description: "Open the next (1) or previous (-1) canvas, wrapping around.",
      params: z.object({ dir: z.union([z.literal(1), z.literal(-1)]).describe("1 = next, -1 = previous") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ dir }) => cycleCanvas(dir),
  );

  reg(
    bus,
    { name: "workspace.list", title: "List canvases", description: "The canvases of the open project in tab order, plus which one is open.", params: z.object({}), result: WorkspaceListSchema, undo: "none", availableWhen: "projectOpen", agentVisible: true },
    () => {
      const app = useApp.getState();
      return {
        projectId: useProjects.getState().activeId,
        activeId: app.activeId,
        canvases: app.canvases.map((c) => ({ id: c.id, name: c.name, updatedAt: c.updatedAt })),
      };
    },
  );
}
