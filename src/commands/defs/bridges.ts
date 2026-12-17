/**
 * docs.* — the Documents bridges as commands (prompts.* moved into the
 * Prompts plugin in Phase 7; library.* moved into the Library plugin in
 * FP1-6 — src/plugins/library/commands.ts). Every handler first awaits the
 * lazily-initialised store it reads. Bodies live in docs/canvasBuilder.ts.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { useDocs } from "../../docs/docsStore";
import { useProjects } from "../../projects/projectsStore";
import { reg } from "../define";
import { term } from "../../plugins/terminal/store";
import { libraryAccess } from "../../state/libraryAccess";

const BuiltCanvasSchema = z.object({
  id: z.string().describe("canvas id"),
  name: z.string().describe("canvas name"),
  live: z.boolean().describe("true when the target was the open canvas (edited through the store, undoable)"),
  added: z.number().describe("nodes added"),
  updated: z.number().describe("nodes updated"),
  removed: z.number().describe("nodes removed"),
});

export function registerBridgeCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "docs.setMasterPromptText",
      risk: "change",
      title: "Set a master prompt",
      description: "Replace the text of one master prompt of a document — what the prompt picker does for a document. Not undoable, like typing in the field.",
      params: z.object({ docId: z.string().describe("document id"), mpId: z.string().describe("master prompt id"), text: z.string().describe("the new prompt text") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ docId, mpId, text }) => {
      await useDocs.getState().init();
      const doc = useDocs.getState().docs[docId];
      if (!doc) throw new KernelError("NOT_FOUND", `No document "${docId}".`, "Open the Brief tab to see document ids.");
      if (!doc.masterPrompts.some((m) => m.id === mpId)) throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no master prompt "${mpId}".`, `Its master prompts: ${doc.masterPrompts.map((m) => m.id).join(", ") || "none"}.`);
      useDocs.getState().patchMasterPrompt(docId, mpId, { text });
    },
  );

  reg(
    bus,
    {
      name: "docs.printJson",
      risk: "change",
      title: "Print document JSON",
      description: "Write the selected document (or the one named) as JSON into the Terminal and return it — what the Terminal's Doc JSON button does.",
      params: z.object({ docId: z.string().optional().describe("a document id; the selected document when omitted") }),
      result: z.object({ docId: z.string(), name: z.string(), json: z.unknown().describe("the document as documentJson() renders it") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ docId }) => {
      await useDocs.getState().init();
      const s = useDocs.getState();
      const id = docId ?? s.selectedId;
      const doc = id ? s.docs[id] : undefined;
      if (!doc) throw new KernelError("NOT_FOUND", docId ? `No document "${docId}".` : "No document is selected.", "Open the Brief tab and select one, or pass docId.");
      const { documentJson } = await import("../../docs/docsCore");
      const json = documentJson(doc);
      term.info("json", `document "${doc.name}" ↓\n${JSON.stringify(json, null, 2)}`);
      return { docId: doc.id, name: doc.name, json };
    },
  );

  reg(
    bus,
    {
      name: "docs.buildCanvases",
      risk: "change",
      title: "Build canvases from a document",
      description: "Create or refresh the UGC and B-Rolls canvases of a script document in the open project. Canvases that are not open are edited in storage (not undoable); the open one is edited live.",
      params: z.object({ docId: z.string().describe("document id") }),
      result: z.object({ summary: z.string().describe("UGC: +a ~u −r · B-Rolls: …"), canvases: z.array(BuiltCanvasSchema).describe("the canvases touched") }),
      undo: "internal", // the live-canvas branch snapshots (one Ctrl+Z); stored canvases are edited in storage
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ docId }, ctx) => {
      await useDocs.getState().init();
      await libraryAccess().store.getState().init(); // FP1-6: the Library plugin's store, through the seam (a no-op while the plugin is off)
      const doc = useDocs.getState().docs[docId];
      if (!doc) throw new KernelError("NOT_FOUND", `No document "${docId}".`, "Open the Brief tab to see document ids.");
      if (doc.groups.length === 0) throw new KernelError("EMPTY_DOC", `Document "${doc.name}" has no lines yet.`, "Write the script first.");
      if (doc.projectId !== useProjects.getState().activeId) throw new KernelError("WRONG_PROJECT", `Document "${doc.name}" belongs to another project.`, "Open that project first; canvases are built inside the document's project.");
      const { buildDocCanvasesReport } = await import("../../docs/canvasBuilder");
      const report = await buildDocCanvasesReport(doc);
      for (const c of report.canvases) ctx.emit("canvas.changed", { canvasId: c.id, reason: "docs-build", live: c.live, added: c.added, updated: c.updated, removed: c.removed });
      return report;
    },
  );
}
