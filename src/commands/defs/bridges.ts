/**
 * library.* / prompts.* / docs.* — the cross-tab bridges as commands. Every
 * handler first awaits the lazily-initialised store it reads (the stores only
 * init when their tab mounts; an agent dispatch before that would see empty
 * maps). Bodies live in library/canvasIn.ts, library/canvasBridge.ts,
 * prompts/canvasOut.ts, prompts/applyPrompt.ts, docs/canvasBuilder.ts.
 */
import { isReadyVideo } from "../../kernel/media/pool";
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { useLibrary } from "../../library/libraryStore";
import { addItemToCanvas, placeScreenshotNode, specOfItem } from "../../library/canvasIn";
import { assignFrameFromSpec } from "../../canvas/frameAssign";
import { usePrompts } from "../../prompts/promptsStore";
import { sendPromptImageToCanvas } from "../../prompts/canvasOut";
import { applyPromptToGenerator } from "../../prompts/applyPrompt";
import { useDocs } from "../../docs/docsStore";
import { useProjects } from "../../projects/projectsStore";
import { reg } from "../define";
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
      description: "File a ready video card (a generated clip or an uploaded video) into the Library under a Canvas · <name> root.",
      params: z.object({ nodeId: z.string().describe("a ready genVideo or video asset node id") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const n = requireNode(nodeId);
      const d = n.data as { status?: string; kind?: string; blobKey?: string; path?: string };
      const isVideo = n.type === "genVideo" || (n.type === "asset" && d.kind === "video");
      if (!isVideo) throw new KernelError("UNSUPPORTED_NODE", `Node "${nodeId}" is not a video card.`, "Only ready video cards can be sent to the Library.");
      if (!isReadyVideo(n) || !(d.blobKey || d.path)) throw new KernelError("NOT_READY", `Video "${nodeId}" is not ready yet.`, "Wait for the card to finish, then retry.");
      const { sendToLibrary } = await import("../../library/canvasBridge");
      await sendToLibrary(nodeId);
    },
  );

  reg(
    bus,
    {
      name: "prompts.sendImageToCanvas",
      title: "Copy prompt image to canvas",
      description: "Drop one of a prompt's example images onto the open canvas as a ready image card, then show the Canvas tab.",
      params: z.object({
        promptId: z.string().describe("prompt id"),
        imageId: z.string().describe("image id inside one of the prompt versions"),
        versionId: z.string().optional().describe("narrow the search to one version"),
      }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ promptId, imageId, versionId }) => {
      await usePrompts.getState().init();
      const prompt = usePrompts.getState().prompts[promptId];
      if (!prompt) throw new KernelError("NOT_FOUND", `No prompt "${promptId}".`, "Open the Prompts tab to see prompt ids.");
      const versions = versionId ? prompt.versions.filter((v) => v.id === versionId) : prompt.versions;
      const img = versions.flatMap((v) => v.images).find((i) => i.id === imageId);
      if (!img) throw new KernelError("NOT_FOUND", `Prompt "${promptId}" has no image "${imageId}".`, "Image ids live under the prompt versions.");
      sendPromptImageToCanvas(img, prompt.title);
    },
  );

  reg(
    bus,
    {
      name: "prompts.pickForGenerator",
      title: "Apply prompt to generator",
      description: "Replace a generator's prompt with the given text (one undo step).",
      params: z.object({ genId: z.string().describe("imageGen or videoGen node id"), text: z.string().describe("prompt text") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ genId, text }) => {
      const n = requireNode(genId);
      if (n.type !== "imageGen" && n.type !== "videoGen") throw new KernelError("NOT_A_GENERATOR", `Node "${genId}" is a ${n.type ?? "node"}, not a generator.`, "Pass an imageGen or videoGen id.");
      applyPromptToGenerator(genId, text);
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
