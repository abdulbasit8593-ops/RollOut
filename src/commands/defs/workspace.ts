/**
 * workspace.* — canvas lifecycle inside the open project. Bodies live in
 * state/controller.ts.
 */
import { z } from "zod";
import { canvasStore } from "../../state/canvasStore";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { useApp } from "../../state/appStore";
import { useProjects } from "../../projects/projectsStore";
import { createCanvas, cycleCanvas, deleteActiveCanvas, duplicateActiveCanvas, jumpToCanvas, renameActiveCanvas, switchToCanvas } from "../../state/controller";
import { reg } from "../define";
import { WorkspaceListSchema } from "../schemas";
import { isTauri } from "../../platform/platform";
import { canvasJsonFileName, packCanvasJson, parseCanvasJson } from "../../canvas/canvasJson";
import { importCanvasDoc, lastSavedAt } from "../../state/controller";

const canvasIdResult = z.object({ canvasId: z.string().nullable().describe("the canvas now open") });

export function registerWorkspaceCommands(bus: CommandBus): void {
  reg(
    bus,
    { name: "workspace.createCanvas", risk: "change", title: "New canvas", description: "Create an empty canvas in the open project and switch to it.", params: z.object({}), result: canvasIdResult, undo: "none", availableWhen: "projectOpen", agentVisible: true },
    async () => {
      await createCanvas();
      return { canvasId: canvasStore.getState().id };
    },
  );

  reg(
    bus,
    {
      name: "workspace.switchCanvas",
      risk: "change",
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
    { name: "workspace.duplicateCanvas", risk: "change", title: "Duplicate canvas", description: "Copy the open canvas (nodes, edges, viewport) into a new canvas right after it and open the copy.", params: z.object({}), result: canvasIdResult, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    async () => {
      await duplicateActiveCanvas();
      return { canvasId: canvasStore.getState().id };
    },
  );

  reg(
    bus,
    {
      name: "workspace.deleteCanvas",
      risk: "change",
      title: "Delete canvas",
      description:
        "Delete the open canvas. mode safe: first move its nodes and edges onto the nearest canvas of this project that is not drawn from a plan, re-file its Library clips there and open it (refused when the project has only this canvas, REJECTED when every other canvas is drawn from a plan). mode purge: delete it together with its Library items. Destructive and NOT undoable — the neighbour is edited in storage while closed, and opening a canvas clears undo history.",
      params: z.object({ mode: z.enum(["safe", "purge"]).describe("safe moves the nodes to a neighbour first; purge deletes everything. Required on purpose: a destructive command must never run from a bare Enter in the palette") }),
      result: canvasIdResult,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ mode }, ctx) => {
      const app = useApp.getState();
      if (mode === "safe" && app.canvases.length < 2) {
        throw new KernelError(
          "SINGLE_CANVAS",
          "This is the only canvas in the project; safe delete has nowhere to move its nodes.",
          'Use mode "purge" to delete it anyway (its Library items go too), or create another canvas first.',
        );
      }
      const r = await deleteActiveCanvas(mode);
      // openCanvas announces canvas.opened for the survivor itself (Phase 3) — emitting it here would double it (E9)
      if (r.mergedInto) ctx.emit("canvas.changed", { canvasId: r.mergedInto, reason: "safe-delete" });
      return { canvasId: r.openedId };
    },
  );

  reg(
    bus,
    {
      name: "workspace.renameCanvas",
      risk: "change",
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
      risk: "change",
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
      risk: "change",
      title: "Next / previous canvas",
      description: "Open the next (1) or previous (-1) canvas, wrapping around.",
      params: z.object({ dir: z.union([z.literal(1), z.literal(-1)]).describe("1 = next, -1 = previous") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ dir }) => cycleCanvas(dir),
  );

  // 2026-09-18: a canvas as ONE JSON file — out through a save dialog, back in through a drop on the canvas (or this command)
  reg(
    bus,
    {
      name: "workspace.exportCanvasJson",
      risk: "change",
      title: "Export canvas as JSON",
      description: "Write the open canvas (nodes, edges, viewport) as one JSON file through a save dialog (a download in the browser). Drop the file on any canvas to load it as a new canvas. The bytes of generated clips stay in this machine's store — the file points at them.",
      params: z.object({}),
      result: z.object({ path: z.string().nullable(), bytes: z.number() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async () => {
      const s = canvasStore.getState();
      const text = packCanvasJson(s.serialize());
      const fileName = canvasJsonFileName(s.name || "canvas");
      if (isTauri) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const { writeTextFile } = await import("@tauri-apps/plugin-fs");
        const path = await save({ defaultPath: fileName, filters: [{ name: "B-Roll Canvas JSON", extensions: ["json"] }] });
        if (!path) return { path: null, bytes: 0 };
        await writeTextFile(path, text);
        useApp.getState().toast(`Exported ${fileName}`);
        return { path, bytes: text.length };
      }
      const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      return { path: null, bytes: text.length };
    },
  );

  reg(
    bus,
    {
      name: "workspace.importCanvasJson",
      risk: "change",
      title: "Import a canvas from JSON",
      description: "Load a canvas exported as JSON (workspace.exportCanvasJson, or any saved canvas document) as a NEW canvas in the open project, right after the open one, and switch to it. The canvas keeps its cards and connections; a generated clip plays when its bytes are in this machine's store.",
      params: z.object({ json: z.string().min(2).describe("the file's text") }),
      result: canvasIdResult,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ json }) => {
      let parsed;
      try {
        parsed = parseCanvasJson(json);
      } catch (e) {
        throw new KernelError("BAD_PARAMS", e instanceof Error ? e.message : String(e), "Export a canvas with the JSON button on the canvas tab bar, then drop that file.");
      }
      const id = await importCanvasDoc(parsed.canvas);
      useApp.getState().toast(`Imported "${parsed.canvas.name}" as a new canvas`);
      return { canvasId: id };
    },
  );

  reg(
    bus,
    {
      name: "workspace.list",
      risk: "read",
      title: "List canvases",
      description: "The canvases of the open project in tab order, plus which one is open. A canvas drawn from a plan carries derivedFrom { planId, section }: it refuses commands that add or remove cards or arrows (change the plan instead).",
      params: z.object({}),
      result: WorkspaceListSchema,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    () => {
      const app = useApp.getState();
      return {
        projectId: useProjects.getState().activeId,
        activeId: app.activeId,
        // a plain save does not re-render the tab strip (C5): this session's saves are read here; a plan's canvas says so (derivedFrom)
        canvases: app.canvases.map((c) => ({ id: c.id, name: c.name, updatedAt: Math.max(c.updatedAt, lastSavedAt(c.id) ?? 0), ...(c.derivedFrom ? { derivedFrom: { ...c.derivedFrom } } : {}) })),
      };
    },
  );
}
