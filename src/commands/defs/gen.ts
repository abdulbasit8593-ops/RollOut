/**
 * gen.* — generation, references, piles and curation as commands.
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
  recollapseBatch,
  setFrameUpload,
  toggleLike,
  togglePick,
} from "../../plugins/gen-kit/genFeature";
import { spawnFrameGens, spawnIngredientGens } from "../../canvas/spawnGens";
import { DEFAULT_ASPECT, DEFAULT_BATCH, DEFAULT_DURATION, DEFAULT_VIDEO_MODE, defaultImageModelId, defaultVideoModelId, quoteFor } from "../../plugins/gen-kit/catalog";
import { getEngineMode } from "../../plugins/gen-kit/engine";
import { listGenerationProviders } from "../../plugins/gen-kit/registry";
import { assignFrame, assignFrameFromSpec } from "../../canvas/frameAssign";
import { reg } from "../define";
import { hasExecutor, runExecutor } from "../../kernel/registry/executors";
import { FrameSpecSchema, NodeIdsSchema } from "../schemas";
import { requireNode, requireNodes, requireSelectedVideoGens } from "./canvas";
import { resolveNodeTypeId } from "../../kernel/registry/nodeTypes";
import type { PriceQuote } from "../../kernel/protocol/commands";
import type { GenKind, GenNodeData } from "../../types";

const genId = z.string().describe("generator node id (flow.imageGen or flow.videoGen)");
const nodeId = z.string().describe("node id");
const batchParams = z.object({ genId, batchId: z.string().describe("batch id (one Run click)") });
const genIdsResult = z.object({ genIds: z.array(z.string()).describe("the new generators' ids, in the images' order") });

/** How long gen.run waits on an executor-backed card before it answers "started". A refusal (BUSY, NOT_AVAILABLE, BAD_PARAMS)
 *  comes back inside this window; the work itself — a transcription takes minutes — never holds the dispatch (the gateway cuts
 *  a tool at 25 s; the owner's MCP test timed out on every Transcribe run, 2026-10-11). */
export const EXECUTOR_GRACE_MS = 250;

/** v6 bridge (FP1-1): the enum accepts the pre-v6 ids too — saved recipes
 *  replay their frozen params — and handlers normalize via the registry. */
export const GenKindParamSchema = z.enum(["flow.imageGen", "flow.videoGen", "imageGen", "videoGen"]).describe("generator kind (the pre-v6 ids imageGen/videoGen are accepted and normalize)");
export const canonicalGenKind = (k: string): GenKind => resolveNodeTypeId(k) as GenKind;

function requireGenerator(id: string) {
  const n = requireNode(id);
  if (n.type !== "flow.imageGen" && n.type !== "flow.videoGen") {
    throw new KernelError("NOT_A_GENERATOR", `Node "${id}" is a ${n.type ?? "node"}, not a generator.`, "Pass a flow.imageGen or flow.videoGen id (graph.get shows node types).");
  }
  return n;
}

/* ------------------- the price of a generation (the spend gate) ------------------- */

/** One request's quote: the placeholder engine sends nothing; otherwise the provider's catalog prices model × count (× seconds)
 *  — for the request's KIND (a model of the other kind does not fit: not known) and for the model really sent (test mode). */
function generationQuote(o: { video: boolean; model: string; count: number; seconds?: number }): PriceQuote {
  if (getEngineMode() === "placeholder") {
    return { amount: 0, unit: "credits", items: `${o.count} ${o.video ? "video" : "image"}${o.count === 1 ? "" : "s"} (placeholder engine: nothing is sent)`, simulated: true };
  }
  return quoteFor(listGenerationProviders()[0]?.id ?? "", o.model, { count: o.count, kind: o.video ? "video" : "image", ...(o.video && o.seconds !== undefined ? { seconds: o.seconds } : {}) });
}

/** What gen.run costs on this card — the generator's model × batch (× its duration for a per-second price), read exactly
 *  as generateImages / generateVideos read it. A card with a local executor (a Transcribe card) sends nothing. A bad id
 *  throws what the handler would (NOT_FOUND, NOT_A_GENERATOR), so nothing runs. */
export function genRunQuote(genId: string): PriceQuote {
  const n = requireNode(genId);
  if (hasExecutor(n.type)) return { amount: 0, unit: "credits", items: "a card that runs on this computer: nothing is sent" };
  requireGenerator(genId);
  const gd = n.data as GenNodeData;
  const video = n.type === "flow.videoGen";
  return generationQuote({ video, model: (video ? gd.videoModel ?? defaultVideoModelId() : gd.model ?? defaultImageModelId()) as string, count: gd.batch ?? DEFAULT_BATCH, seconds: gd.durationSec ?? DEFAULT_DURATION });
}

/** What gen.rerun will run — its handler and its price read this one answer: the card's RECORDED settings, and the
 *  original generator when its settings still match (its CURRENT batch applies), else none (a fresh one, batch 1). */
function rerunTarget(cardId: string) {
  const card = requireNode(cardId);
  if (card.type !== "genImage" && card.type !== "genVideo") {
    throw new KernelError("NOT_A_RESULT", `Node "${cardId}" is a ${card.type ?? "node"}, not a result card.`, "Pass a genImage or genVideo id.");
  }
  const d = card.data as Record<string, unknown>;
  const isImage = card.type === "genImage";
  const recorded = isImage
    ? { prompt: String(d.prompt ?? ""), model: (d.model as string) ?? defaultImageModelId(), aspect: (d.aspect as string) ?? DEFAULT_ASPECT }
    : {
        prompt: String(d.prompt ?? ""),
        videoModel: (d.videoModel as string) ?? defaultVideoModelId(),
        durationSec: (d.durationSec as number) ?? DEFAULT_DURATION,
        aspect: (d.aspect as string) ?? DEFAULT_ASPECT,
        mode: (d.mode as string) ?? DEFAULT_VIDEO_MODE,
      };
  const nodes = canvasStore.getState().nodes;
  const gen = nodes.find((n) => n.id === (d.genId as string));
  const gd = (gen?.data ?? {}) as Record<string, unknown>;
  const sameSettings =
    gen &&
    (gen.type === (isImage ? "flow.imageGen" : "flow.videoGen")) &&
    String(gd.prompt ?? "") === recorded.prompt &&
    (isImage
      ? ((gd.model as string) ?? defaultImageModelId()) === (recorded as { model: string }).model &&
        ((gd.aspect as string) ?? DEFAULT_ASPECT) === recorded.aspect
      : ((gd.videoModel as string) ?? defaultVideoModelId()) === (recorded as { videoModel: string }).videoModel &&
        ((gd.durationSec as number) ?? DEFAULT_DURATION) === (recorded as { durationSec: number }).durationSec &&
        ((gd.aspect as string) ?? DEFAULT_ASPECT) === recorded.aspect &&
        ((gd.mode as string) ?? DEFAULT_VIDEO_MODE) === (recorded as { mode: string }).mode);
  const reuse = sameSettings && gen ? gen : undefined;
  const quote = (): PriceQuote =>
    generationQuote({
      video: !isImage,
      model: isImage ? (recorded as { model: string }).model : (recorded as { videoModel: string }).videoModel,
      count: reuse ? ((gd.batch as number) ?? DEFAULT_BATCH) : 1,
      ...(isImage ? {} : { seconds: (recorded as { durationSec: number }).durationSec }),
    });
  return { card, d, isImage, recorded, reuse, quote };
}

export function registerGenCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "gen.run",
      title: "Run generator",
      description: "Run a generator: N result cards appear at once (queued), then the jobs fill them in. Returns as soon as the cards exist; watch node statuses (get_graph / get_runs) for progress. It spends: the price is the generator's model × batch (× seconds for a per-second price) from the provider's catalog — the model the provider really SENDS (in test mode its cheap tier; a model of the other kind does not fit and is not known) — and it runs only inside an amount a person approved (spend.list) — otherwise NEEDS_APPROVAL, with the quote in the detail. A plugin node type with an executor (a Transcribe card) runs through the plugin host instead (on this computer, free): the command answers as soon as the run is accepted (a refusal such as BUSY or NOT_AVAILABLE still comes back) and the card's status says how it ends.",
      params: z.object({ genId }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
      risk: "spend",
      price: ({ genId }) => genRunQuote(genId),
    },
    async ({ genId }, ctx) => {
      const n = requireNode(genId);
      // Phase 7 (J13): a plugin node type with an executor runs through the host, inside a kernel run under the plugin's id
      // the node status standard: the card settles on the canvas it was started on (captured here), whatever is open when it ends
      if (hasExecutor(n.type)) {
        const canvasId = canvasStore.getState().id ?? undefined;
        // the host settles the card (lastRun) and narrates the outcome whatever happens; the command only waits long enough
        // for an immediate refusal to surface, then lets the run go on without it
        const work = runExecutor({ id: n.id, type: n.type as string, data: n.data as Record<string, unknown> }, { ...(canvasId ? { canvasId } : {}), commandId: ctx.commandId });
        const first = await Promise.race([
          work.then(() => "done" as const, (err: unknown) => ({ err })),
          new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), EXECUTOR_GRACE_MS)),
        ]);
        if (typeof first === "object") throw first.err;
        if (first === "pending") work.catch(() => undefined); // settled on the card by the host; nothing left to say here
        return;
      }
      requireGenerator(genId);
      const runCtx = { ...ctx.ctx, commandId: ctx.commandId, nodeId: genId };
      if (n.type === "flow.imageGen") await generateImages(genId, { ctx: runCtx });
      else await generateVideos(genId, { ctx: runCtx });
    },
  );

  reg(
    bus,
    {
      name: "gen.newGeneratorFrom",
      risk: "change",
      title: "New generator from media",
      description: "Add a generator to the right of an image or video card, wired to it as a reference (image → first frame for video generators). Returns the new generator's id — set its prompt with canvas.commitPrompt, its settings with canvas.setNodeParams, then gen.run it.",
      params: z.object({ sourceId: z.string().describe("image or video node id"), kind: GenKindParamSchema }),
      result: z.object({ genId: z.string().describe("the new generator's node id") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ sourceId, kind }) => {
      requireNode(sourceId);
      const made = canonicalGenKind(kind) === "flow.imageGen" ? newGenFromImage(sourceId) : newVideoFromMedia(sourceId);
      if (!made) throw new KernelError("NOT_FOUND", `Node "${sourceId}" is not on the open canvas.`, "graph.get lists the open canvas's nodes.");
      return { genId: made };
    },
  );

  reg(
    bus,
    {
      name: "gen.addReferenceUploads",
      risk: "change",
      title: "Add reference uploads…",
      description: "Open the native picker and wire the chosen images (or videos, when the model allows) into a generator as references.",
      params: z.object({ genId }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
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
      risk: "change",
      title: "Upload a frame…",
      description: "Open the native picker and put the chosen image into a video generator's first or last frame slot.",
      params: z.object({ genId, slot: z.enum(["first", "last"]).describe("frame slot") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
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
      risk: "change",
      title: "Set start/end frame",
      description: "Use an image already on the canvas as the first or last frame of every SELECTED video generator (each gets its own clone of the image). Select the generators first.",
      params: z.object({ sourceId: z.string().describe("id of an image node on the canvas"), slot: z.enum(["first", "last"]).describe("frame slot") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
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
      risk: "change",
      title: "Set frame from an image",
      description: "Use an image that may not be on the canvas (a Library item, a file) as the first/last frame — or an ingredient — of every SELECTED video generator. Select the generators first.",
      params: z.object({ spec: FrameSpecSchema, slot: z.enum(["first", "last", "ingredient"]).describe("frame slot, or ingredient") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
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
      risk: "change",
      title: "Video generators from images (frame)",
      description: "For each image, add a video generator to its right with that image as the first or last frame. Returns the new generators' ids in the images' order.",
      params: z.object({ imageIds: NodeIdsSchema, slot: z.enum(["first", "last"]).describe("frame slot") }),
      result: genIdsResult,
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ imageIds, slot }) => {
      requireNodes(imageIds);
      return { genIds: spawnFrameGens(imageIds, slot) };
    },
  );

  reg(
    bus,
    {
      name: "gen.spawnIngredientGenerators",
      risk: "change",
      title: "Generators from images (ingredients)",
      description: "Add a generator fed by the images as ingredients — one generator for all of them, or one per image. Returns the new generators' ids (one, or one per image in order).",
      params: z.object({
        imageIds: NodeIdsSchema,
        kind: GenKindParamSchema,
        mode: z.enum(["one", "each"]).describe("one generator for all images, or one per image"),
      }),
      result: genIdsResult,
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ imageIds, kind, mode }) => {
      requireNodes(imageIds);
      return { genIds: spawnIngredientGens(imageIds, canonicalGenKind(kind), mode) };
    },
  );


  reg(
    bus,
    { name: "gen.togglePick", risk: "change", title: "Pick / unpick result", description: "Toggle a result card as a keeper; the rest of its batch piles up.", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      togglePick(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.toggleLike", risk: "change", title: "Like / unlike", description: "Toggle the heart on a card; liked cards never collapse into a pile.", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      toggleLike(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.expandStack", risk: "change", title: "Expand pile", description: "Spread the pile this card sits in (a reference pile or a result batch).", params: z.object({ nodeId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId }) => {
      requireNode(nodeId);
      expandStackFor(nodeId);
    },
  );

  reg(
    bus,
    { name: "gen.expandBatch", risk: "change", title: "Expand batch", description: "Spread a whole result batch into a column.", params: batchParams, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      expandBatch(genId, batchId);
    },
  );

  reg(
    bus,
    { name: "gen.recollapseBatch", risk: "change", title: "Re-pile batch", description: "Pile the unpicked results of a batch back up.", params: batchParams, undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      recollapseBatch(genId, batchId);
    },
  );

  reg(
    bus,
    {
      name: "gen.deleteUnpicked",
      risk: "change",
      title: "Delete unpicked results",
      description: "Delete every result of a batch that is not picked (one undo step).",
      params: batchParams,
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    ({ genId, batchId }) => {
      requireGenerator(genId);
      deleteUnpicked(genId, batchId);
    },
  );

  reg(
    bus,
    { name: "gen.expandRefs", risk: "change", title: "Show references", description: "Spread a generator's reference pile into a column.", params: z.object({ genId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId }) => {
      requireGenerator(genId);
      expandRefs(genId);
    },
  );

  reg(
    bus,
    { name: "gen.collapseRefs", risk: "change", title: "Stack references", description: "Pile a generator's unliked ingredient references (frame slots and liked ones stay).", params: z.object({ genId }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ genId }) => {
      requireGenerator(genId);
      collapseRefs(genId);
    },
  );

  reg(
    bus,
    {
      name: "gen.rerun",
      title: "Re-run with same settings",
      description:
        "Run a result card's RECORDED settings again (the card's recorded provenance, not the generator's possibly-changed data). Reuses the original generator when its settings still match (its CURRENT batch applies); otherwise seeds a fresh one near the card with batch 1 and NO reference edges (a card cannot reconstruct its refs) — undoing that path takes two steps (cards, then generator), mirroring the manual add+run flow. Old video cards without recorded aspect/mode fall back to defaults, narrated. It spends like gen.run (priced before anything is seeded; the gen.run it dispatches rides on the same approval).",
      params: z.object({ nodeId: nodeId.describe("a genImage or genVideo card id") }),
      result: z.object({ genId: z.string().describe("the generator that ran"), created: z.boolean().describe("true when a fresh generator was seeded") }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
      risk: "spend",
      price: ({ nodeId: cardId }) => rerunTarget(cardId).quote(),
    },
    async ({ nodeId: cardId }, cctx) => {
      const { card, d, isImage, recorded, reuse: gen } = rerunTarget(cardId);
      if (!isImage && (d.aspect === undefined || d.mode === undefined)) {
        // pre-Phase-12 cards never recorded these — say what is being assumed
        cctx.log("info", `re-run: this older card recorded no aspect/mode — using ${recorded.aspect} / ${(recorded as { mode?: string }).mode}`);
      }
      let targetGenId: string;
      let created = false;
      if (gen) {
        targetGenId = gen.id; // the original generator still says exactly what the card recorded
      } else {
        // seed a fresh generator near the card from its RECORDED settings.
        // TWO undo steps by design (addGenNode snapshots, then gen.run's
        // insertBatch snapshots): Ctrl+Z removes the cards, Ctrl+Z again the
        // generator — exactly the manual add-then-run flow (ch17 decision row).
        created = true;
        const pos = { x: card.position.x, y: card.position.y + (typeof card.height === "number" ? card.height : 200) + 60 };
        targetGenId = canvasStore.getState().addGenNode(isImage ? "flow.imageGen" : "flow.videoGen", pos);
        canvasStore.getState().updateNodeData(targetGenId, { ...recorded, batch: 1 });
      }
      const r = await cctx.dispatch("gen.run", { genId: targetGenId });
      if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail);
      return { genId: targetGenId, created };
    },
  );
}
