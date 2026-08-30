/**
 * gen.* — generation, references, piles, curation and rearrange as commands.
 * Every body stays in genFeature.ts / spawnGens.ts / frameAssign.ts.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import {
  addRefUploads,
  collapseRefs,
  deleteUnpicked,
  expandBatch,
  expandRefs,
  expandStackFor,
  generateImages,
  generateVideos,
  newGenFromImage,
  newVideoFromMedia,
  rearrange,
  recollapseBatch,
  setFrameUpload,
  toggleLike,
  togglePick,
} from "../../gen/genFeature";
import { spawnFrameGens, spawnIngredientGens } from "../../canvas/spawnGens";
import { assignFrame, assignFrameFromSpec } from "../../canvas/frameAssign";
import { reg } from "../define";
import { hasExecutor, runExecutor } from "../../kernel/registry/executors";
import { FrameSpecSchema, NodeIdsSchema } from "../schemas";
import { requireNode, requireNodes, requireSelectedVideoGens } from "./canvas";

const genId = z.string().describe("generator node id (imageGen or videoGen)");
const nodeId = z.string().describe("node id");
const batchParams = z.object({ genId, batchId: z.string().describe("batch id (one Run click)") });

function requireGenerator(id: string) {
  const n = requireNode(id);
  if (n.type !== "imageGen" && n.type !== "videoGen") {
    throw new KernelError("NOT_A_GENERATOR", `Node "${id}" is a ${n.type ?? "node"}, not a generator.`, "Pass an imageGen or videoGen id (graph.get shows node types).");
  }
  return n;
}

export function registerGenCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "gen.run",
      title: "Run generator",
      description: "Run a generator: N result cards appear at once (queued), then the jobs fill them in. Returns as soon as the cards exist; watch node statuses for progress. A plugin node type with an executor runs through the plugin host instead (a run under the plugin's id).",
      params: z.object({ genId }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ genId }, ctx) => {
      const n = requireNode(genId);
      // Phase 7 (J13): a plugin node type with an executor runs through the host, inside a kernel run under the plugin's id
      if (hasExecutor(n.type)) return runExecutor({ id: n.id, type: n.type as string, data: n.data as Record<string, unknown> });
      requireGenerator(genId);
      const runCtx = { ...ctx.ctx, commandId: ctx.commandId, nodeId: genId };
      if (n.type === "imageGen") await generateImages(genId, { ctx: runCtx });
      else await generateVideos(genId, { ctx: runCtx });
    },
  );

  reg(
    bus,
    {
      name: "gen.newGeneratorFrom",
      title: "New generator from media",
      description: "Add a generator to the right of an image or video card, wired to it as a reference (image → first frame for video generators).",
      params: z.object({ sourceId: z.string().describe("image or video node id"), kind: z.enum(["imageGen", "videoGen"]).describe("generator kind to create") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ sourceId, kind }) => {
      requireNode(sourceId);
      if (kind === "imageGen") newGenFromImage(sourceId);
      else newVideoFromMedia(sourceId);
    },
  );

  reg(
    bus,
    {
      name: "gen.addReferenceUploads",
      title: "Add reference uploads…",
      description: "Open the native picker and wire the chosen images (or videos, when the model allows) into a generator as references.",
      params: z.object({ genId }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async ({ genId }) => {
      requireGenerator(genId);
      await addRefUploads(genId);
    },
  );

  reg(
    bus,
    {
      name: "gen.setFrameUpload",
      title: "Upload a frame…",
      description: "Open the native picker and put the chosen image into a video generator's first or last frame slot.",
      params: z.object({ genId, slot: z.enum(["first", "last"]).describe("frame slot") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async ({ genId, slot }) => {
      requireGenerator(genId);
      await setFrameUpload(genId, slot);
    },
  );

  reg(
    bus,
    {
      name: "gen.assignFrame",
      title: "Set start/end frame",
      description: "Use an image already on the canvas as the first or last frame of every SELECTED video generator (each gets its own clone of the image). Select the generators first.",
      params: z.object({ sourceId: z.string().describe("id of an image node on the canvas"), slot: z.enum(["first", "last"]).describe("frame slot") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ sourceId, slot }) => {
      requireNode(sourceId);
      requireSelectedVideoGens();
      assignFrame(sourceId, slot);
    },
  );

  reg(
    bus,
    {
      name: "gen.assignFrameFromSpec",
      title: "Set frame from an image",
      description: "Use an image that may not be on the canvas (a Library item, a file) as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first.",
      params: z.object({ spec: FrameSpecSchema, slot: z.enum(["first", "last", "ingredient"]).describe("frame slot, or ingredient") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ spec, slot }) => {
      requireSelectedVideoGens();
      assignFrameFromSpec(spec, slot);
    },
  );

  reg(
    bus,
    {
      name: "gen.spawnFrameGenerators",
      title: "Video generators from images (frame)",
      description: "For each image, add a video generator to its right with that image as the first or last frame.",
      params: z.object({ imageIds: NodeIdsSchema, slot: z.enum(["first", "last"]).describe("frame slot") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ imageIds, slot }) => {
      requireNodes(imageIds);
      spawnFrameGens(imageIds, slot);
    },
  );

  reg(
    bus,
    {
      name: "gen.spawnIngredientGenerators",
      title: "Generators from images (ingredients)",
      description: "Add a generator fed by the images as ingredients — one generator for all of them, or one per image.",
      params: z.object({
        imageIds: NodeIdsSchema,
        kind: z.enum(["videoGen", "imageGen"]).describe("generator kind"),
        mode: z.enum(["one", "each"]).describe("one generator for all images, or one per image"),
      }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ imageIds, kind, mode }) => {
      requireNodes(imageIds);
      spawnIngredientGens(imageIds, kind, mode);
    },
  );

  reg(
    bus,
    {
      name: "gen.rearrange",
      title: "Rearrange",
      description: "Auto-arrange generators, references and results: the given nodes, else the selection, else the whole canvas (one undo step).",
      params: z.object({ nodeIds: NodeIdsSchema.optional().describe("scope; default: the selection, or everything") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ nodeIds }) => {
      if (nodeIds) requireNodes(nodeIds);
      const all = canvasStore.getState().nodes;
      const selected = all.filter((n) => n.selected).map((n) => n.id);
      rearrange(nodeIds ?? (selected.length > 0 ? selected : all.map((n) => n.id)));
    },
  );

  reg(
    bus,
    { name: "gen.togglePick", title: "Pick / unpick result", description: "Toggle a result card as a keeper; the rest of its batch piles up.", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      togglePick(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.toggleLike", title: "Like / unlike", description: "Toggle the heart on a card; liked cards never pile up on Rearrange.", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      toggleLike(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.expandStack", title: "Expand pile", description: "Spread the pile this card sits in (a reference pile or a result batch).", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      expandStackFor(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.expandBatch", title: "Expand batch", description: "Spread a whole result batch into a column.", params: batchParams, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      expandBatch(genId, batchId);
    },
  );

  reg(
    bus,
    { name: "gen.recollapseBatch", title: "Re-pile batch", description: "Pile the unpicked results of a batch back up.", params: batchParams, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      recollapseBatch(genId, batchId);
    },
  );

  reg(
    bus,
    { name: "gen.deleteUnpicked", title: "Delete unpicked results", description: "Delete every result of a batch that is not picked (one undo step).", params: batchParams, undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      deleteUnpicked(genId, batchId);
    },
  );

  reg(
    bus,
    { name: "gen.expandRefs", title: "Show references", description: "Spread a generator's reference pile into a column.", params: z.object({ genId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId }) => {
      requireGenerator(genId);
      expandRefs(genId);
    },
  );

  reg(
    bus,
    { name: "gen.collapseRefs", title: "Stack references", description: "Pile a generator's unliked ingredient references (frame slots and liked ones stay).", params: z.object({ genId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId }) => {
      requireGenerator(genId);
      collapseRefs(genId);
    },
  );
}
