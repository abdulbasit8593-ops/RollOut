/**
 * Everything the generation module DOES lives here — for BOTH image and
 * video generators (the components only render and call in):
 *
 *   generateImages() / generateVideos()   Run → N status-free cards (their run says "Generating") →
 *                                         local placeholder renders
 *   addRefUploads()      blue button → upload references (ingredients)
 *   setFrameUpload()     frames mode → upload the first/last frame image
 *   togglePick()         curate a batch: picked stay blue, rest grey + pile
 *   expand/collapse      piles for references and unpicked results
 *   deleteUnpicked()     right-click a grey pile → remove those results
 *   newGenFromImage()    + on an image → fresh image generator fed by it
 *   newVideoFromMedia()  + → video generator (image = first frame,
 *                        video = Omni ingredient)
 *
 * The layout is self-managing: every state change above re-runs the pure
 * position math in canvas/autoLayout.ts. Users never hand-arrange this graph.
 */
import type { Edge, Node } from "@xyflow/react";
import { canvasStore, onEdgeCreated } from "../../state/canvasStore";
import { useApp } from "../../state/appStore";
import { workPending } from "../../kernel/events/work";
import type { EventCtx } from "../../kernel/protocol/events";
import { getRf } from "../../canvas/rfInstance";
import {
  batchColumnX,
  columnLayout,
  keepPileColumn,
  REF_GAP_X,
  stackLayout,
  type Sized,
} from "../../canvas/autoLayout";
import { refEdge, resultEdge } from "../../canvas/edgeRules";
import { capacityConflicts, getNodeType } from "../../kernel/registry/nodeTypes";
import { sizeFor, UNKNOWN_BOX, type Box } from "../../kernel/registry/nodeGeometry";
import { createNode } from "../../canvas/createNode";
import { generateImageBatch, generateVideoBatch, getEngineMode, type GenRunEnd, type GenRunTarget } from "./engine";
import { handleOf } from "../../kernel/media/pool";
import { mediaService } from "../../kernel/media/mediaService";
import { KernelError } from "../../kernel/protocol/errors";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { patchNodeAnywhere, settleNodeRuns, type SettleNodeRunArgs } from "../../kernel/runs/nodeOutcome";
import { PRIORITY } from "../../kernel/media/scheduler";
import { proveVideoPoster } from "../../media/ensurePoster";
import { storePicture } from "../../media/pictures";
import { mediaScheduler } from "../../media/mediaWiring";
import { peaksJob } from "../../media/jobs/peaksJob";
import { providerRuntime } from "./runtime";
import { computeRunKey, genHistory, refIdentity } from "./runKey";
import { dispatch } from "../../kernel/commands/bus";
import { type GenBatchOutcome, type GenImageResult, type GenRef, type GenVideoResult } from "./transport";
import { term } from "../terminal/store";
import {
  DEFAULT_ASPECT,
  DEFAULT_BATCH,
  DEFAULT_DURATION,
  DEFAULT_VIDEO_MODE,
  defaultImageModelId,
  defaultVideoModelId,
  videoRefCapableModelId,
  videoRefsAllowed,
} from "../../plugins/gen-kit/catalog";
import { getStorage } from "../../storage/storage";
import { primePosterUrl } from "../../media/posterUrls";
import { enqueueProbe } from "../../state/controller";
import { pickMediaFiles } from "../../platform/platform";
import { kindFromName } from "../../utils/format";
import { newId } from "../../utils/ids";
import type {
  Aspect,
  AssetNodeData,
  Batch,
  FlowEdgeData,
  GenImageData,
  GenNodeData,
  GenVideoData,
  ModelId,
  VideoModelId,
  VideoMode,
} from "../../types";

/* ------------------------------ small helpers ------------------------------ */

/** Node types a generator can produce (they share the curation fields). */
const RESULT_KINDS = ["genImage", "genVideo"];
interface ResultData {
  genId: string;
  batchId: string;
  /** stable creation order — grouping/layout must NEVER rely on array
      position, because piles reorder the nodes array for paint order */
  seq?: number;
  picked?: boolean;
  liked?: boolean;
  dimmed?: boolean;
  stacked?: boolean;
}

const nodes = () => canvasStore.getState().nodes;
const edges = () => canvasStore.getState().edges;
const byId = (id: string) => nodes().find((n) => n.id === id);

function w(n: Node, fallback: number): number {
  return n.measured?.width ?? (typeof n.width === "number" ? n.width : fallback);
}
function h(n: Node, fallback: number): number {
  return n.measured?.height ?? (typeof n.height === "number" ? n.height : fallback);
}
/** a generator's box — its manifest's size rule (F3: the declared 440x212), never a literal here */
function generatorBox(type: string | undefined): Box {
  const m = getNodeType(type);
  return (m && sizeFor(m, {})) ?? { w: UNKNOWN_BOX.w, h: UNKNOWN_BOX.h };
}

function genGeometry(gen: Node) {
  const box = generatorBox(gen.type);
  return {
    left: gen.position.x,
    right: gen.position.x + w(gen, box.w),
    centerY: gen.position.y + h(gen, box.h) / 2,
  };
}

function edgeData(e: Edge): FlowEdgeData | undefined {
  return e.data as FlowEdgeData | undefined;
}

/** All reference edges feeding a generator (frame slots + ingredients). */
function refEdgesOf(genId: string): Edge[] {
  return edges().filter((e) => e.target === genId && edgeData(e)?.kind === "ref");
}
/** Ingredient refs only — these are the ones that pile up. */
function ingredientEdgesOf(genId: string): Edge[] {
  return refEdgesOf(genId).filter((e) => !edgeData(e)?.slot);
}
export function slotEdgeOf(genId: string, slot: "first" | "last"): Edge | undefined {
  return refEdgesOf(genId).find((e) => edgeData(e)?.slot === slot);
}
export function refNodesOf(genId: string): Node[] {
  const ids = ingredientEdgesOf(genId).map((e) => e.source);
  return nodes().filter((n) => ids.includes(n.id));
}

/** a generator's results, grouped by batch in creation order */
function seqOf(n: Node): number {
  const s = (n.data as unknown as ResultData).seq;
  return typeof s === "number" ? s : Number.MAX_SAFE_INTEGER;
}

function batchesOf(genId: string): { batchId: string; members: Node[] }[] {
  const out: { batchId: string; members: Node[] }[] = [];
  for (const n of nodes()) {
    if (!RESULT_KINDS.includes(n.type ?? "")) continue;
    const d = n.data as unknown as ResultData;
    if (d.genId !== genId) continue;
    let g = out.find((b) => b.batchId === d.batchId);
    if (!g) {
      g = { batchId: d.batchId, members: [] };
      out.push(g);
    }
    g.members.push(n);
  }
  // deterministic order by CREATION, immune to array reshuffles
  for (const g of out) g.members.sort((a, b) => seqOf(a) - seqOf(b));
  out.sort((a, b) => seqOf(a.members[0]) - seqOf(b.members[0]));
  return out;
}

let seqCounter = 0;

/** Pipeline gens name their takes after the line: "P1-L1 - First, apples." */
function resultName(gen: Node | undefined, prompt: string, kind: "image" | "video", i: number): string {
  const d = gen?.data as { label?: string; lineText?: string } | undefined;
  if (d?.label) return `${d.label} - ${(d.lineText ?? "").slice(0, 60)}`.trim();
  return prompt.trim() ? prompt.trim().slice(0, 26) : `${kind} ${i + 1}`;
}

function nextSeq(): number {
  for (const n of nodes()) {
    const v = (n.data as unknown as ResultData).seq;
    if (typeof v === "number" && v >= seqCounter) seqCounter = v + 1;
  }
  return seqCounter++;
}

/** Shared: insert a batch of result nodes + edges as one undo step — the LAST canvas-store write before the settle. */
function insertBatch(genId: string, created: Node[]): void {
  const stamped = created.map((n) => ({ ...n, data: { ...n.data, seq: nextSeq() } }));
  const newEdges = stamped.map((n) => resultEdge(genId, n.id));
  canvasStore.getState().mutate((draft) => ({
    nodes: [...draft.nodes, ...stamped],
    edges: [...draft.edges, ...newEdges],
  }));
  workPending(created.length, "gen", { nodeId: genId });
}

/** The canvas a Run's cards live on, CAPTURED at the click (a settle writes it even after a tab switch); null = no canvas open. */
function runCanvasOf(ctx: EventCtx | undefined): string | null {
  const id = ctx?.canvasId ?? canvasStore.getState().id;
  if (!id) term.warn("gen", "run: no canvas is open — nothing to generate into", undefined, ctx);
  return id ?? null;
}

/** a result card's box for a requested aspect — its manifest's size rule (the one geometry, createNode), never a table here */
function resultBox(type: "genImage" | "genVideo", aspect: Aspect): Box {
  const m = getNodeType(type);
  return (m && sizeFor(m, { aspect })) ?? { w: UNKNOWN_BOX.w, h: UNKNOWN_BOX.h };
}

function batchPositions(gen: Node, count: number, card: Box) {
  const geo = genGeometry(gen);
  const batchIndex = batchesOf(gen.id).length;
  const colX = batchColumnX(geo.right, batchIndex, card.w);
  return columnLayout(
    Array.from({ length: count }, () => ({ w: card.w, h: card.h })),
    geo.centerY,
    { leftEdgeX: colX },
  );
}

/* ------------------------------ generation ------------------------------ */

/**
 * Phase 12 "honest caching": if this EXACT request already finished `done` in
 * this project, hint the user with a non-blocking toast — and proceed either
 * way (generation is non-deterministic; skipping would be a lie). Fires once
 * per Run click. No project in ctx (headless tests) or no wired hooks = no-op.
 */
async function warnIfDuplicate(runKey: string, ctx?: EventCtx): Promise<void> {
  const h = genHistory();
  const projectId = ctx?.projectId;
  if (!h || !projectId) return;
  try {
    const hit = await h.find(projectId, runKey);
    if (!hit) return;
    useApp
      .getState()
      .toast(
        "You generated this exact request before — it's on the canvas.",
        hit.nodeId ? { label: "Show it", run: () => void showPriorResult({ nodeId: hit.nodeId!, canvasId: hit.canvasId }) } : undefined,
      );
  } catch {
    /* a hint must never break a run */
  }
}

/** The Processes showNode dance: switch canvas if needed, then focus the card
 *  (the FlowCanvas "id" handler self-clears with its own toast on a miss). */
async function showPriorResult(hit: { nodeId: string; canvasId?: string }): Promise<void> {
  if (hit.canvasId && hit.canvasId !== canvasStore.getState().id) {
    const sw = await dispatch("workspace.switchCanvas", { canvasId: hit.canvasId }, { source: "ui" });
    if (!sw.ok) return;
  }
  const v = await dispatch("view.set", { view: "canvas" }, { source: "ui" });
  if (!v.ok) return;
  useApp.getState().setPendingFocus({ key: "id", value: hit.nodeId });
}

export async function generateImages(genId: string, opts?: { instant?: boolean; ctx?: EventCtx }): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const gd = gen.data as GenNodeData;
  const model: ModelId = gd.model ?? defaultImageModelId();
  const aspect: Aspect = gd.aspect ?? DEFAULT_ASPECT;
  const batch: Batch = gd.batch ?? DEFAULT_BATCH;
  const prompt = gd.prompt ?? "";

  const runCanvasId = runCanvasOf(opts?.ctx);
  if (!runCanvasId) return;
  const positions = batchPositions(gen, batch, resultBox("genImage", aspect));
  const batchId = newId("batch");
  // Phase 12 "honest caching": ONE fingerprint per Run click; the check is
  // fire-and-forget (a hint toast) so card insertion stays synchronous.
  const runKey = computeRunKey({ kind: "gen.image", model, testMode: providerRuntime().testMode(), engineMode: getEngineMode(), aspect, prompt, refs: refNodesOf(genId).map(refIdentity) });
  void warnIfDuplicate(runKey, opts?.ctx);
  term.info("gen", `run: ${batch}× image — ${model} · ${aspect} — "${prompt.trim().slice(0, 60)}"`, undefined, opts?.ctx);
  // born status-free (the node status standard S6): the card's live state is its run's, its outcome the settle's lastRun
  const created: Node[] = positions.map((pos, i) => {
    const data: GenImageData = {
      genId,
      batchId,
      prompt,
      model,
      aspect,
      name: resultName(gen, prompt, "image", i),
      picked: false,
    };
    return createNode("genImage", pos, data as unknown as Record<string, unknown>, { id: newId("genimg") }); // the box, measured mirror and handles from the manifest
  });
  insertBatch(genId, created);

  // ONE job for the whole batch (a ×4 is ONE provider request that comes back as four)
  const settle = runBatchIntoCards({
    genId,
    kind: "gen.image",
    runCanvasId,
    created,
    ctx: opts?.ctx,
    run: (hooks) =>
      generateImageBatch({
        prompt,
        model,
        aspect,
        seed: Date.now() % 100000,
        count: created.length,
        refs: refInputsOf(genId),
        label: `image ×${created.length} "${prompt.trim().slice(0, 32)}"`,
        runKey,
        batchId,
        ...hooks,
      }),
    store: async (n, result) => {
      const blobKey = `genimg:${n.id}`;
      await storePicture({ sourceKey: blobKey, bytes: result.blob }); // an image card's picture is itself: stored, primed, its thumbnail made
      return { blobKey, width: result.width, height: result.height, avgColor: result.avgColor };
    },
  });
  if (opts?.instant) await settle;
}

/** a generator's ingredient references as the transport wants them: the bytes' handle + the provider's id when a card already carries one */
function refInputsOf(genId: string): GenRef[] {
  const out: GenRef[] = [];
  for (const n of refNodesOf(genId)) {
    const d = n.data as { blobKey?: string; path?: string; ephemeral?: boolean; provider?: { mediaId?: string } };
    const handle = handleOf(d);
    if (!handle) continue;
    out.push({ handle, nodeId: n.id, ...(d.provider?.mediaId ? { providerMediaId: d.provider.mediaId } : {}) });
  }
  return out;
}

function slotInputOf(genId: string, slot: "first" | "last"): GenRef | undefined {
  const e = slotEdgeOf(genId, slot);
  const n = e ? byId(e.source) : undefined;
  if (!n) return undefined;
  const d = n.data as { blobKey?: string; path?: string; ephemeral?: boolean; provider?: { mediaId?: string } };
  const handle = handleOf(d);
  return handle ? { handle, nodeId: n.id, ...(d.provider?.mediaId ? { providerMediaId: d.provider.mediaId } : {}) } : undefined;
}

type CardPatch = { blobKey: string; posterKey?: string; width: number; height: number; avgColor: string };
type SettleItem = Omit<SettleNodeRunArgs, "canvasId">;

/** a slot the provider did not fill — its own reason for THIS slot (a refused tile, a missing item), never a blanket message */
function slotError(reason: string | undefined): KernelError {
  return new KernelError("JOB_FAILED", reason ?? "The provider delivered fewer items than requested.");
}

/**
 * The fan-in shared by images and videos (the node status standard S6): ONE
 * batch job whose run names EVERY card (`nodeIds`) and the canvas they were
 * made on — while it works nothing writes the canvas store (a card's live
 * state is its run's, in the registry). When the job ends the engine hands
 * the outcome to `settle` BEFORE the run leaves the registry: each card's
 * bytes are stored, then ONE `settleNodeRuns` call writes every card's media
 * + lastRun on the captured canvas (open: one store commit; closed: its
 * stored document) — done with its bytes and the provider's identity, failed
 * with the provider's own reason for that slot; a cancel calms every card.
 * Every card also carries the run's id (provenance: "Show run"). The
 * references the provider uploaded on the way are remembered on their cards
 * (`patchNodeAnywhere` — a later run attaches them by id instead of
 * re-uploading).
 */
function runBatchIntoCards(p: {
  genId: string;
  kind: "gen.image" | "gen.video";
  runCanvasId: string;
  created: Node[];
  ctx?: EventCtx;
  run: (hooks: { ctx: EventCtx; target: GenRunTarget; settle: (end: GenRunEnd<GenBatchOutcome>) => Promise<void> }) => Promise<GenBatchOutcome>;
  store: (n: Node, result: GenImageResult | GenVideoResult) => Promise<CardPatch>;
}): Promise<void> {
  const { genId, kind, runCanvasId, created } = p;
  let settled = false;
  const settle = async (end: GenRunEnd<GenBatchOutcome>): Promise<void> => {
    settled = true;
    const { runId } = end;
    const items: SettleItem[] = [];
    if (end.ok) {
      for (const [i, n] of created.entries()) {
        const item = end.value.items[i];
        if (!item?.ok) {
          items.push({ nodeId: n.id, outcome: { status: "failed", runId, kind, error: slotError(item?.error) }, patch: { runId } });
          continue;
        }
        try {
          const media = await p.store(n, item.result);
          items.push({ nodeId: n.id, outcome: { status: "done", runId, kind }, patch: { ...media, ...(item.result.provider ? { provider: item.result.provider } : {}), runId } });
        } catch (err) {
          items.push({ nodeId: n.id, outcome: { status: "failed", runId, kind, error: err }, patch: { runId } });
        }
      }
    } else {
      // a cancel is the user stopping it — a calm state, no error text; a failure carries the error the queue already logged in full
      for (const n of created) items.push({ nodeId: n.id, outcome: end.cancelled ? { status: "cancelled", runId, kind } : { status: "failed", runId, kind, error: end.error }, patch: { runId } });
    }
    await settleNodeRuns(runCanvasId, items);
    if (end.ok) for (const r of end.value.refs ?? []) if (r.nodeId) await patchNodeAnywhere({ canvasId: runCanvasId, nodeId: r.nodeId, patch: { provider: r.provider } });
  };
  return (async () => {
    try {
      await p.run({
        ctx: { ...p.ctx, nodeId: created[0]?.id, canvasId: runCanvasId }, // the queue narration names the batch's first card
        target: { nodeIds: created.map((n) => n.id), canvasId: runCanvasId, lane: "gen", verb: "Generating", generatorId: genId },
        settle,
      });
    } catch (err) {
      // the settle wrote the cards' outcome and the queue logged the failure in full — unless no run could even
      // be created (then no settle ran, and the cards must not sit there waiting for one)
      if (!settled) {
        term.error("gen", `run: the batch could not start: ${err instanceof Error ? err.message : String(err)}`, undefined, p.ctx);
        await settleNodeRuns(runCanvasId, created.map((n) => ({ nodeId: n.id, outcome: { status: "failed" as const, kind, error: err } })));
      }
    } finally {
      for (const n of created) workPending(-1, "gen", { nodeId: n.id });
    }
  })();
}

/**
 * A generated clip's waveform, made ONCE from the bytes in hand (a blob-backed clip
 * has no file a worker could stream): a `peaks` need at background priority, held
 * while a gesture or playback is busy, persisted by the job; the need is let go
 * once the result lands (the scheduler keeps the answer for the session).
 */
function declareClipPeaks(nodeId: string, blobKey: string, durationSec: number, bytes: Blob): void {
  const owner = `gen:${nodeId}`;
  const spec = peaksJob({ src: "blob", key: blobKey }, durationSec, false, bytes);
  mediaScheduler.declare(owner, [spec], PRIORITY.background);
  if (mediaScheduler.peek(spec.key)) {
    mediaScheduler.release(owner);
    return;
  }
  const off = mediaScheduler.subscribe(spec.key, () => {
    if (!mediaScheduler.peek(spec.key)) return;
    off();
    mediaScheduler.release(owner);
  });
}

export async function generateVideos(genId: string, opts?: { instant?: boolean; ctx?: EventCtx }): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const gd = gen.data as GenNodeData;
  const model: VideoModelId = gd.videoModel ?? defaultVideoModelId();
  const durationSec = gd.durationSec ?? DEFAULT_DURATION;
  const batch: Batch = gd.batch ?? DEFAULT_BATCH;
  const prompt = gd.prompt ?? "";

  const aspect = ((gen.data as GenNodeData).aspect ?? "9:16") as Aspect;
  const vmode = gd.mode ?? DEFAULT_VIDEO_MODE;
  const runCanvasId = runCanvasOf(opts?.ctx);
  if (!runCanvasId) return;
  const positions = batchPositions(gen, batch, resultBox("genVideo", aspect));
  const batchId = newId("batch");
  // frame-slot refs are NOT in refNodesOf (it lists ingredients only) — two
  // frames-mode runs with different first/last images must hash differently,
  // and slot position is meaningful, so they ride prefixed (review round)
  const slotRefs = (["first", "last"] as const).flatMap((slot) => {
    const e = slotEdgeOf(genId, slot);
    const n = e ? byId(e.source) : undefined;
    return n ? [`${slot}:${refIdentity(n)}`] : [];
  });
  const runKey = computeRunKey({ kind: "gen.video", model, testMode: providerRuntime().testMode(), engineMode: getEngineMode(), aspect, durationSec, mode: vmode, prompt, refs: [...refNodesOf(genId).map(refIdentity), ...slotRefs] });
  void warnIfDuplicate(runKey, opts?.ctx);
  term.info("gen", `run: ${batch}× video — ${model} · ${aspect} · ${durationSec}s ${vmode} — "${prompt.trim().slice(0, 60)}"`, undefined, opts?.ctx);
  // born status-free (the node status standard S6), like the image cards
  const created: Node[] = positions.map((pos, i) => {
    const data: GenVideoData = {
      genId,
      batchId,
      prompt,
      videoModel: model,
      durationSec,
      // Phase 12: recorded so "re-run with same settings" needs no guessing
      aspect,
      mode: vmode,
      name: resultName(gen, prompt, "video", i),
      picked: false,
    };
    return createNode("genVideo", pos, data as unknown as Record<string, unknown>, { id: newId("genvid") });
  });
  insertBatch(genId, created);

  // ONE job for the whole batch; frames mode sends the first / last images, ingredients mode the pile
  const settle = runBatchIntoCards({
    genId,
    kind: "gen.video",
    runCanvasId,
    created,
    ctx: opts?.ctx,
    run: (hooks) =>
      generateVideoBatch({
        prompt,
        model,
        durationSec,
        aspect,
        mode: vmode,
        seed: Date.now() % 100000,
        count: created.length,
        refs: vmode === "ingredients" ? refInputsOf(genId) : [],
        frames: vmode === "frames" ? { first: slotInputOf(genId, "first"), last: slotInputOf(genId, "last") } : undefined,
        label: `video ×${created.length} "${prompt.trim().slice(0, 32)}"`,
        runKey,
        batchId,
        ...hooks,
      }),
    store: async (n, result) => {
      const stored = await storeGeneratedVideo({ sourceKey: `genvid:${n.id}`, blob: result.blob, poster: "poster" in result ? result.poster : undefined, label: n.id });
      declareClipPeaks(n.id, stored.blobKey, durationSec, result.blob); // the waveform from the bytes in hand, once
      return { blobKey: stored.blobKey, posterKey: stored.posterKey, width: stored.width ?? result.width, height: stored.height ?? result.height, avgColor: stored.avgColor ?? result.avgColor };
    },
  });
  if (opts?.instant) await settle;
}

/**
 * A generated clip, stored the one way both makers share (a canvas result card and a plan's take): the clip's bytes
 * (not a picture) written ONCE under `sourceKey` with their URL warmed; its poster PROVEN (FP3-0: the provider's
 * thumbnail when it decodes, else the clip's first frame decoded locally — so a clip never shows the broken-image
 * glyph) and written through the one picture writer under `poster:<sourceKey>`, its card thumbnail with it. The
 * proven poster's size and colour come back when a local decode made them. `label` names the clip in the Terminal.
 */
export async function storeGeneratedVideo(o: { sourceKey: string; blob: Blob; poster?: Blob; label?: string }): Promise<{ blobKey: string; posterKey?: string; width?: number; height?: number; avgColor?: string }> {
  const blobKey = o.sourceKey;
  const posterKey = `poster:${blobKey}`;
  // the clip's bytes (not a picture): stored once, their URL warmed
  await getStorage().setPoster(blobKey, o.blob);
  primePosterUrl(blobKey, o.blob);
  const proven = await proveVideoPoster(o.poster ?? null, await mediaService.url({ src: "blob", key: blobKey }));
  if (proven.source === "decoded") term.debug("media", `poster for ${o.label ?? blobKey}: the provider sent none — decoded the first frame locally`);
  await storePicture({ sourceKey: posterKey, bytes: proven.poster }); // the one picture writer: poster + its card thumbnail
  return {
    blobKey,
    posterKey,
    ...(proven.width !== undefined ? { width: proven.width } : {}),
    ...(proven.height !== undefined ? { height: proven.height } : {}),
    ...(proven.avgColor !== undefined ? { avgColor: proven.avgColor } : {}),
  };
}

/* --------------------------- reference handling --------------------------- */

/** Column order on the generator's left: frame slots first, then ingredients. */
function leftColumnNodes(genId: string): Node[] {
  const first = slotEdgeOf(genId, "first")?.source;
  const last = slotEdgeOf(genId, "last")?.source;
  const slots = [first, last]
    .filter((id): id is string => Boolean(id))
    .map((id) => byId(id))
    .filter((n): n is Node => Boolean(n));
  return [...slots, ...refNodesOf(genId)];
}

/** Lay the references out as an expanded column hugging the generator's left. */
export function expandRefs(genId: string): void {
  const gen = byId(genId);
  if (!gen) return;
  const all = leftColumnNodes(genId);
  if (all.length === 0) return;
  const movable = all.filter((m) => !isAnchoredElsewhere(m));
  const anchoredIds = new Set(all.filter(isAnchoredElsewhere).map((m) => m.id));
  const geo = genGeometry(gen);
  const sizes: Sized[] = movable.map((m) => ({ w: w(m, 176), h: h(m, 310) }));
  const positions = columnLayout(sizes, geo.centerY, { rightEdgeX: geo.left - REF_GAP_X });
  const movableIds = new Set(movable.map((m) => m.id));
  const edgeIds = new Set(ingredientEdgesOf(genId).map((e) => e.id));

  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => {
        if (movableIds.has(n.id))
          return {
            ...n,
            position: positions[movable.findIndex((m) => m.id === n.id)],
            zIndex: 0,
            data: { ...n.data, stacked: false },
          };
        if (anchoredIds.has(n.id)) return { ...n, zIndex: 0, data: { ...n.data, stacked: false } };
        if (n.id === genId) return { ...n, data: { ...n.data, refsCollapsed: false } };
        return n;
      }),
      edges: draft.edges.map((e) =>
        edgeIds.has(e.id) ? { ...e, hidden: false, data: { ...e.data, countLabel: undefined } } : e,
      ),
    }),
    { snapshot: false },
  );
}

/**
 * Pile the ingredient references. Liked (♥) references never pile — they
 * keep a full slot in the column; the pile itself takes one real slot after
 * them, so nothing can overlap. One visible edge carries the pile count.
 */
export function collapseRefs(genId: string): void {
  const gen = byId(genId);
  if (!gen) return;
  const members = refNodesOf(genId).filter((m) => !isAnchoredElsewhere(m));
  const slots = slotNodesOf(genId).filter((m) => !isAnchoredElsewhere(m));
  const keeps = [...slots, ...members.filter((m) => Boolean((m.data as { liked?: boolean }).liked))];
  const pile = members.filter((m) => !(m.data as { liked?: boolean }).liked);
  if (pile.length < 2) {
    expandRefs(genId);
    return;
  }
  const geo = genGeometry(gen);
  const keepSizes: Sized[] = keeps.map((m) => ({ w: w(m, 176), h: h(m, 310) }));
  const pileTop: Sized = { w: w(pile[0], 176), h: h(pile[0], 310) };
  const { keepPositions, pileAnchor } = keepPileColumn(keepSizes, pileTop, geo.centerY, {
    rightEdgeX: geo.left - REF_GAP_X,
  });
  const pilePositions = stackLayout(pile.length, pileAnchor!);
  const refEds = ingredientEdgesOf(genId);
  const pileIds = new Set(pile.map((m) => m.id));
  const topMemberId = pile[pile.length - 1].id;

  canvasStore.getState().mutate(
    (draft) => {
      const nodes = draft.nodes.map((n) => {
        const keepAt = keeps.findIndex((m) => m.id === n.id);
        if (keepAt !== -1)
          return { ...n, position: keepPositions[keepAt], zIndex: 0, data: { ...n.data, stacked: false } };
        const pileAt = pile.findIndex((m) => m.id === n.id);
        if (pileAt !== -1)
          return { ...n, position: pilePositions[pileAt], zIndex: 0, data: { ...n.data, stacked: true } };
        if (n.id === genId) return { ...n, data: { ...n.data, refsCollapsed: true } };
        return n;
      });
      return {
        // cascade order = array order (later paints on top); zIndex stays 0
        nodes: raiseInArray(nodes, pile.map((m) => m.id)),
        edges: draft.edges.map((e) => {
          if (!refEds.some((r) => r.id === e.id)) return e;
          if (!pileIds.has(e.source)) return { ...e, hidden: false, data: { ...e.data, countLabel: undefined } };
          const isTop = e.source === topMemberId;
          return {
            ...e,
            hidden: !isTop,
            data: { ...e.data, countLabel: isTop ? pile.length : undefined },
          };
        }),
      };
    },
    { snapshot: false },
  );
}

/**
 * A reference that is ANOTHER generator's result is anchored — its producer
 * owns its position. Consumer generators must never move or pile it.
 */
function isAnchoredElsewhere(n: Node): boolean {
  if (!RESULT_KINDS.includes(n.type ?? "")) return false;
  const producer = byId((n.data as unknown as ResultData).genId);
  return Boolean(producer);
}

/** Move these nodes to the END of the array in order — RF paints later
 *  nodes on top, which gives piles their cascade without touching zIndex
 *  (node zIndex leaks onto connected edges in RF v12 and hides them). */
function raiseInArray(nodes: Node[], orderedIds: string[]): Node[] {
  const wanted = new Set(orderedIds);
  const rest = nodes.filter((n) => !wanted.has(n.id));
  const byIdMap = new Map(nodes.map((n) => [n.id, n]));
  return [...rest, ...orderedIds.map((id) => byIdMap.get(id)!).filter(Boolean)];
}

/** frame-slot source nodes (frames mode) — always expanded, never piled */
function slotNodesOf(genId: string): Node[] {
  const first = slotEdgeOf(genId, "first")?.source;
  const last = slotEdgeOf(genId, "last")?.source;
  return [first, last]
    .filter((id): id is string => Boolean(id))
    .map((id) => byId(id))
    .filter((n): n is Node => Boolean(n));
}

/** What file kinds may this generator take as ingredient references? */
function allowedRefKinds(gen: Node): ("image" | "video")[] {
  if (gen.type === "flow.imageGen") return ["image"];
  const d = gen.data as GenNodeData;
  return videoRefsAllowed(d.videoModel, d.mode ?? DEFAULT_VIDEO_MODE)
    ? ["image", "video"]
    : ["image"];
}

/** Blue button: upload files and wire them in as ingredient references. */
export async function addRefUploads(genId: string): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const allowed = allowedRefKinds(gen);
  const picked = await pickMediaFiles();
  const files = picked.filter((f) => allowed.includes(kindFromName(f.name) as "image" | "video"));
  const skipped = picked.length - files.length;
  if (skipped > 0)
    useApp.getState().toast(
      allowed.includes("video")
        ? `${skipped} unsupported file${skipped === 1 ? "" : "s"} skipped`
        : `${skipped} non-image file${skipped === 1 ? "" : "s"} skipped (images only here)`,
    );
  if (files.length === 0) return;

  // Compute the full expanded column (slots + existing + the new ones).
  const existing = leftColumnNodes(genId);
  const geo = genGeometry(gen);
  const sizes: Sized[] = [
    ...existing.map((m) => ({ w: w(m, 176), h: h(m, 310) })),
    ...files.map(() => ({ w: 172, h: 330 })),
  ];
  const positions = columnLayout(sizes, geo.centerY, { rightEdgeX: geo.left - REF_GAP_X });

  // Reposition what's already there into the top of the column.
  const existingIds = existing.map((m) => m.id);
  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => {
        const at = existingIds.indexOf(n.id);
        return at === -1 ? n : { ...n, position: positions[at], zIndex: 0, data: { ...n.data, stacked: false } };
      }),
      edges: draft.edges,
    }),
    { snapshot: false },
  );

  // New placeholders take the remaining slots and get wired in.
  const created = canvasStore
    .getState()
    .addAssetPlaceholders(files, { x: 0, y: 0 }, positions.slice(existing.length));
  const newEdges = created.map((c) => refEdge(c.nodeId, genId));
  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes,
      edges: [
        ...draft.edges.map((e) =>
          e.target === genId && edgeData(e)?.kind === "ref"
            ? { ...e, hidden: false, data: { ...e.data, countLabel: undefined } }
            : e,
        ),
        ...newEdges,
      ],
    }),
    { snapshot: false },
  );
  canvasStore.getState().updateNodeData(genId, { refsCollapsed: false });
  workPending(created.length, "ingest", { nodeId: genId });
  enqueueProbe(created);
}

/** Frames mode: upload ONE image into the first/last frame slot. */
export async function setFrameUpload(genId: string, slot: "first" | "last"): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const picked = await pickMediaFiles();
  const image = picked.find((f) => kindFromName(f.name) === "image");
  if (!image) {
    if (picked.length > 0) useApp.getState().toast("Frame references must be images");
    return;
  }

  const geo = genGeometry(gen);
  // Two fixed slots to the generator's left: first on top, last below.
  const slotPositions = columnLayout(
    [
      { w: 172, h: 330 },
      { w: 172, h: 330 },
    ],
    geo.centerY,
    { rightEdgeX: geo.left - REF_GAP_X },
  );
  const pos = slot === "first" ? slotPositions[0] : slotPositions[1];

  const created = canvasStore.getState().addAssetPlaceholders([image], { x: 0, y: 0 }, [pos]);
  const fresh = created.map((c) => refEdge(c.nodeId, genId, slot));
  canvasStore.getState().mutate(
    (draft) => {
      // the slot holds one edge: the previous occupant leaves (H8)
      const gone = new Set(fresh.flatMap((e) => capacityConflicts(e, draft.edges, gen.type).evict.map((x) => x.id)));
      return { nodes: draft.nodes, edges: [...draft.edges.filter((e) => !gone.has(e.id)), ...fresh] };
    },
    { snapshot: false },
  );
  workPending(created.length, "ingest", { nodeId: genId });
  enqueueProbe(created);
}

/* ----------------------------- batch curation ----------------------------- */

function toneFor(picked: boolean, anyPicked: boolean): FlowEdgeData["tone"] {
  if (!anyPicked) return "normal";
  return picked ? "accent" : "dim";
}

/**
 * Recompute a batch's layout + edge styling. The KEEP set — picked, liked
 * (♥), or still generating — stays as a full column; everything else piles
 * into ONE slot at the column's end (so overlap is structurally impossible).
 * With nothing curated yet and expandUnpicked=false, unused results pile too
 * (what re-collapsing a pile asks for); expandUnpicked=true spreads everything.
 */
export function curateBatch(genId: string, batchId: string, expandUnpicked = false): void {
  const gen = byId(genId);
  if (!gen) return;
  const group = batchesOf(genId).find((b) => b.batchId === batchId);
  if (!group) return;
  const members = group.members;
  const batchIndex = batchesOf(genId).findIndex((b) => b.batchId === batchId);
  const geo = genGeometry(gen);
  const cardW = Math.max(...members.map((m) => w(m, 200)));
  const colX = batchColumnX(geo.right, batchIndex, cardW);

  const dataOf = (m: Node) => m.data as unknown as ResultData;
  // A result that feeds ANOTHER generator (as ingredient or frame) is in
  // active use — it must never disappear into a pile.
  const consumedIds = new Set(
    members
      .filter((m) => edges().some((e) => e.source === m.id && edgeData(e)?.kind === "ref" && byId(e.target)))
      .map((m) => m.id),
  );
  // a card whose run is still live (queued or working) stays in the column — the registry says so, never node data;
  // a finished card (cancelled included) piles like any other
  const isKeep = (m: Node) =>
    Boolean(dataOf(m).picked) ||
    Boolean(dataOf(m).liked) ||
    consumedIds.has(m.id) ||
    runRegistry.activeForNode(m.id) !== undefined;
  const anyPicked = members.some((m) => dataOf(m).picked);
  const keeps = members.filter(isKeep);
  const rest = members.filter((m) => !isKeep(m));
  // piles need at least two cards — a lone leftover just stays visible
  const collapseThem = !expandUnpicked && rest.length >= 2;

  // Positions ------------------------------------------------------------
  const updates = new Map<string, { position: { x: number; y: number }; zIndex: number; stacked: boolean }>();
  if (!collapseThem) {
    const sizes = members.map((m) => ({ w: w(m, 200), h: h(m, 300) }));
    const positions = columnLayout(sizes, geo.centerY, { leftEdgeX: colX });
    members.forEach((m, i) => updates.set(m.id, { position: positions[i], zIndex: 0, stacked: false }));
  } else {
    const keepSizes = keeps.map((m) => ({ w: w(m, 200), h: h(m, 300) }));
    const pileTop: Sized = { w: w(rest[0], 200), h: h(rest[0], 300) };
    const { keepPositions, pileAnchor } = keepPileColumn(keepSizes, pileTop, geo.centerY, { leftEdgeX: colX });
    keeps.forEach((m, i) => updates.set(m.id, { position: keepPositions[i], zIndex: 0, stacked: false }));
    const pilePositions = stackLayout(rest.length, pileAnchor!);
    rest.forEach((m, i) => updates.set(m.id, { position: pilePositions[i], zIndex: 0, stacked: true }));
  }

  // Edge styling ----------------------------------------------------------
  const topPileId = collapseThem ? rest[rest.length - 1]?.id : undefined;
  const memberEdge = (e: Edge) =>
    e.source === genId && members.some((m) => m.id === e.target) && edgeData(e)?.kind === "result";

  canvasStore.getState().mutate(
    (draft) => {
      const mapped = draft.nodes.map((n) => {
        const u = updates.get(n.id);
        if (!u) return n;
        const d = n.data as unknown as ResultData;
        return {
          ...n,
          position: u.position,
          zIndex: u.zIndex,
          data: {
            ...n.data,
            stacked: u.stacked,
            dimmed: anyPicked && !d.picked && !d.liked && !consumedIds.has(n.id),
          },
        };
      });
      return {
      // pile cascade via array order — zIndex must stay 0 or RF hides edges
      nodes: collapseThem ? raiseInArray(mapped, rest.map((m) => m.id)) : mapped,
      edges: draft.edges.map((e) => {
        if (!memberEdge(e)) return e;
        const target = members.find((m) => m.id === e.target)!;
        const td = target.data as unknown as ResultData;
        const picked = Boolean(td.picked);
        const inPile = collapseThem && !isKeep(target);
        const isTop = e.target === topPileId;
        return {
          ...e,
          hidden: inPile && !isTop,
          data: {
            ...e.data,
            tone: (td.liked || consumedIds.has(target.id)) && !picked ? "normal" : toneFor(picked, anyPicked),
            countLabel: isTop && inPile ? rest.length : undefined,
          },
        };
      }),
      };
    },
    { snapshot: false },
  );
}

export function toggleLike(nodeId: string): void {
  const node = byId(nodeId);
  if (!node) return;
  const liked = Boolean((node.data as { liked?: boolean }).liked);
  canvasStore.getState().updateNodeData(nodeId, { liked: !liked });
}

export function togglePick(nodeId: string): void {
  const node = byId(nodeId);
  if (!node || !RESULT_KINDS.includes(node.type ?? "")) return;
  const d = node.data as unknown as ResultData;
  canvasStore.getState().updateNodeData(nodeId, { picked: !d.picked });
  curateBatch(d.genId, d.batchId);
}

export function expandBatch(genId: string, batchId: string): void {
  curateBatch(genId, batchId, true);
}
export function recollapseBatch(genId: string, batchId: string): void {
  curateBatch(genId, batchId, false);
}

/** Right-click a grey pile → remove the results nobody picked. */
export function deleteUnpicked(genId: string, batchId: string): void {
  const group = batchesOf(genId).find((b) => b.batchId === batchId);
  if (!group) return;
  const doomed = new Set(
    group.members.filter((m) => !(m.data as unknown as ResultData).picked).map((m) => m.id),
  );
  if (doomed.size === 0) return;
  canvasStore.getState().mutate((draft) => ({
    nodes: draft.nodes.filter((n) => !doomed.has(n.id)),
    edges: draft.edges.filter((e) => !doomed.has(e.source) && !doomed.has(e.target)),
  }));
  useApp.getState().toast(`Deleted ${doomed.size} unselected`);
  curateBatch(genId, batchId);
}

/** Clicking any card in a pile opens that pile back up. */
export function expandStackFor(nodeId: string): void {
  const node = byId(nodeId);
  if (!node) return;
  // A hidden ref edge from this node means it's sitting in a reference pile.
  const hiddenRef = edges().find(
    (e) => e.source === nodeId && edgeData(e)?.kind === "ref" && (e.hidden || edgeData(e)?.countLabel),
  );
  if (hiddenRef) {
    expandRefs(hiddenRef.target);
    return;
  }
  if (RESULT_KINDS.includes(node.type ?? "")) {
    const d = node.data as unknown as ResultData;
    expandBatch(d.genId, d.batchId);
  }
}

/* ------------------------------- + button -------------------------------- */

function placeGenAfter(mediaNodeId: string, kind: "flow.imageGen" | "flow.videoGen"): string | null {
  const media = byId(mediaNodeId);
  if (!media) return null;
  const mediaW = w(media, 200);
  const centerY = media.position.y + h(media, 300) / 2;
  const box = generatorBox(kind);
  const pos = { x: media.position.x + mediaW + REF_GAP_X, y: centerY - box.h / 2 };
  const genId = canvasStore.getState().addGenNode(kind, pos);
  getRf()?.setCenter(pos.x + box.w / 2, pos.y + box.h / 2, {
    zoom: Math.max(getRf()?.getZoom() ?? 1, 0.9),
    duration: 380,
  });
  useApp.getState().setFocusPrompt(genId);
  return genId;
}

/** "+ → Generate image": new image generator in front, fed by this image. */
export function newGenFromImage(imageNodeId: string): string | null {
  const genId = placeGenAfter(imageNodeId, "flow.imageGen");
  if (!genId) return null;
  canvasStore.getState().mutate(
    (draft) => ({ nodes: draft.nodes, edges: [...draft.edges, refEdge(imageNodeId, genId)] }),
    { snapshot: false },
  );
  return genId;
}

/**
 * "+ → Generate video": new video generator in front. An image lands in the
 * FIRST FRAME slot (frames mode); a video becomes an ingredient on a
 * video-ref-capable model.
 */
export function newVideoFromMedia(mediaNodeId: string): string | null {
  const media = byId(mediaNodeId);
  if (!media) return null;
  const isVideo =
    media.type === "genVideo" || (media.type === "asset" && (media.data as AssetNodeData).kind === "video");
  const genId = placeGenAfter(mediaNodeId, "flow.videoGen");
  if (!genId) return null;
  if (isVideo) {
    // not a default: a video ingredient is legal only on a model+mode the catalog allows (videoRefsAllowed),
    // so the generator is born in a configuration that can accept the clip (videoRefCapableModelId asks the catalog)
    canvasStore
      .getState()
      .updateNodeData(genId, { videoModel: videoRefCapableModelId(), mode: "ingredients" as VideoMode });
    canvasStore.getState().mutate(
      (draft) => ({ nodes: draft.nodes, edges: [...draft.edges, refEdge(mediaNodeId, genId)] }),
      { snapshot: false },
    );
  } else {
    canvasStore.getState().mutate(
      (draft) => ({ nodes: draft.nodes, edges: [...draft.edges, refEdge(mediaNodeId, genId, "first")] }),
      { snapshot: false },
    );
  }
  return genId;
}

/* --------------------- react to hand-drawn connections -------------------- */

onEdgeCreated((edge) => {
  const d = edgeData(edge);
  if (d?.kind !== "ref") return;

  // Frame slots hold exactly ONE image — a new connection replaces the old (the registry's capacity rule, H8;
  // still applied here, inside the listener's microtask, so the snapshot the store took covers both edges).
  if (d.slot) {
    canvasStore.getState().mutate(
      (draft) => {
        const gone = new Set(capacityConflicts(edge, draft.edges, draft.nodes.find((n) => n.id === edge.target)?.type).evict.map((e) => e.id));
        return { nodes: draft.nodes, edges: gone.size ? draft.edges.filter((e) => !gone.has(e.id)) : draft.edges };
      },
      { snapshot: false },
    );
    return;
  }

  // Self-managing layout: a new ingredient joins the column (or the pile).
  const gen = byId(edge.target);
  const collapsed = Boolean((gen?.data as GenNodeData | undefined)?.refsCollapsed);
  if (collapsed && refNodesOf(edge.target).length >= 2) collapseRefs(edge.target);
  else expandRefs(edge.target);
});
