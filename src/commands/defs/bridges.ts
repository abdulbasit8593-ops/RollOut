/**
 * library.* / docs.* — the cross-tab bridges as commands (prompts.* moved
 * into the Prompts plugin in Phase 7). Every
 * handler first awaits the lazily-initialised store it reads (the stores only
 * init when their tab mounts; an agent dispatch before that would see empty
 * maps). Bodies live in library/canvasIn.ts, library/canvasBridge.ts,
 * docs/canvasBuilder.ts.
 */
import { isReadyVideo } from "../../kernel/media/pool";
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { useLibrary } from "../../library/libraryStore";
import { addItemToCanvas, placeScreenshotNode, specOfItem } from "../../library/canvasIn";
import { assignFrameFromSpec } from "../../canvas/frameAssign";
import { useDocs } from "../../docs/docsStore";
import { useProjects } from "../../projects/projectsStore";
import { reg } from "../define";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { term } from "../../plugins/terminal/store";
import { requireNode, requireSelectedVideoGens } from "./canvas";

const itemId = z.string().describe("library item id (br_…)");

async function requireItem(id: string) {
  await useLibrary.getState().init();
  const item = useLibrary.getState().items[id];
  if (!item) throw new KernelError("NOT_FOUND", `No library item "${id}".`, "Library item ids start with br_; open the Library tab to see them.");
  return item;
}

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
      name: "library.addItemToCanvas",
      title: "Add Library item to canvas",
      description: "Drop a Library clip or image onto the open canvas at the screen centre as a ready asset card that remembers its Library twin.",
      params: z.object({ itemId }),
      result: z.object({ nodeId: z.string().describe("the new node id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ itemId }) => ({ nodeId: addItemToCanvas(await requireItem(itemId)) }),
  );

  reg(
    bus,
    {
      name: "library.assignItemFrame",
      title: "Use Library image as frame / ingredient",
      description: "Use a Library image as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first.",
      params: z.object({ itemId, slot: z.enum(["first", "last", "ingredient"]).describe("frame slot, or ingredient") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ itemId, slot }) => {
      const item = await requireItem(itemId);
      if ((item.mediaKind ?? "video") !== "image") throw new KernelError("UNSUPPORTED_ITEM", `Library item "${itemId}" is a video; frames and ingredients must be images.`, "Pick an image item.");
      requireSelectedVideoGens();
      assignFrameFromSpec(specOfItem(item), slot);
    },
  );

  reg(
    bus,
    {
      name: "library.screenshotToCanvas",
      title: "Place screenshot beside its video",
      description: "After a screenshot was taken from a clip and ingested into the Library, place it as an image card in the row to the right of that clip on the open canvas. nodeId is null when the clip is not on this canvas.",
      params: z.object({
        itemId: z.string().describe("library id of the ingested screenshot"),
        sourceItemId: z.string().describe("library id of the clip it was taken from"),
        name: z.string().describe("card name"),
        width: z.number().positive().describe("screenshot pixel width"),
        height: z.number().positive().describe("screenshot pixel height"),
      }),
      result: z.object({ nodeId: z.string().nullable().describe("the new node id, or null when the source clip is not on the open canvas") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async (p) => {
      await requireItem(p.itemId);
      return { nodeId: placeScreenshotNode(p) };
    },
  );

  reg(
    bus,
    {
      name: "library.sendNodeToLibrary",
      title: "Send to Library",
      description: "File a ready media card — a generated clip or image, an uploaded video or image — into the Library under a Canvas · <name> root (one identity per bytes, whichever door). Since FP1-2 the Inspector's Details tab offers it for anything not in the Library yet.",
      params: z.object({ nodeId: z.string().describe("a ready genVideo / genImage card or a ready asset node id") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const n = requireNode(nodeId);
      const d = n.data as { status?: string; kind?: string; blobKey?: string; path?: string };
      // the media kind comes from the MANIFEST (a non-system out port), never a type literal (pack §4)
      const kind = mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
      if (kind === null) throw new KernelError("UNSUPPORTED_NODE", `Node "${nodeId}" is not a media card.`, "Only ready media cards (video or image) can be sent to the Library.");
      if (kind === "image") {
        // FP1-2: images take the librarify body the old double-click editor used (the same G8 identity rule)
        if (d.status !== "ready") throw new KernelError("NOT_READY", `Image "${nodeId}" is not ready yet.`, "Wait for the card to finish, then retry.");
        const { librarifyNode } = await import("../../canvas/openMediaEditor");
        if (!(await librarifyNode(n))) throw new KernelError("NOT_READY", `Image "${nodeId}" has no bytes to file.`, "Its stored bytes are missing — regenerate or re-import it.");
        return;
      }
      if (!isReadyVideo(n) || !(d.blobKey || d.path)) throw new KernelError("NOT_READY", `Video "${nodeId}" is not ready yet.`, "Wait for the card to finish, then retry.");
      const { sendToLibrary } = await import("../../library/canvasBridge");
      await sendToLibrary(nodeId);
    },
  );

  reg(
    bus,
    {
      name: "docs.setMasterPromptText",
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
      if (!doc) throw new KernelError("NOT_FOUND", `No document "${docId}".`, "Open the Documents tab to see document ids.");
      if (!doc.masterPrompts.some((m) => m.id === mpId)) throw new KernelError("NOT_FOUND", `Document "${doc.name}" has no master prompt "${mpId}".`, `Its master prompts: ${doc.masterPrompts.map((m) => m.id).join(", ") || "none"}.`);
      useDocs.getState().patchMasterPrompt(docId, mpId, { text });
    },
  );

  reg(
    bus,
    {
      name: "docs.printJson",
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
      if (!doc) throw new KernelError("NOT_FOUND", docId ? `No document "${docId}".` : "No document is selected.", "Open the Documents tab and select one, or pass docId.");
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
      await useLibrary.getState().init();
      const doc = useDocs.getState().docs[docId];
      if (!doc) throw new KernelError("NOT_FOUND", `No document "${docId}".`, "Open the Documents tab to see document ids.");
      if (doc.groups.length === 0) throw new KernelError("EMPTY_DOC", `Document "${doc.name}" has no lines yet.`, "Write the script first.");
      if (doc.projectId !== useProjects.getState().activeId) throw new KernelError("WRONG_PROJECT", `Document "${doc.name}" belongs to another project.`, "Open that project first; canvases are built inside the document's project.");
      const { buildDocCanvasesReport } = await import("../../docs/canvasBuilder");
      const report = await buildDocCanvasesReport(doc);
      for (const c of report.canvases) ctx.emit("canvas.changed", { canvasId: c.id, reason: "docs-build", live: c.live, added: c.added, updated: c.updated, removed: c.removed });
      return report;
    },
  );
}
