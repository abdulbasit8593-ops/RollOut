/**
 * Everything the generation module DOES lives here — for BOTH image and
 * video generators (the components only render and call in):
 *
 *   generateImages() / generateVideos()   Run → N "Generating…" cards →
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
import { eventHub } from "../../kernel/events/hub";
import type { EventCtx } from "../../kernel/protocol/events";
import { getRf } from "../../canvas/rfInstance";
import gsap from "gsap";
import {
  batchColumnX,
  columnLayout,
  keepPileColumn,
  REF_GAP_X,
  stackLayout,
  type Sized,
} from "../../canvas/autoLayout";
import { refEdge, resultEdge } from "../../canvas/edgeRules";
import { capacityConflicts } from "../../kernel/registry/nodeTypes";
import { generateImageBatch, generateVideoBatch, getEngineMode } from "./engine";
import { handleOf } from "../../kernel/media/pool";
import { mediaService } from "../../kernel/media/mediaService";
import { proveVideoPoster } from "../../media/ensurePoster";
import { providerRuntime } from "./runtime";
import { computeRunKey, genHistory, refIdentity } from "./runKey";
import { dispatch } from "../../kernel/commands/bus";
import { errorParts, isCancellation, type GenBatchOutcome, type GenImageResult, type GenRef, type GenVideoResult, type JobPhase } from "./transport";
import { term } from "../terminal/store";
import {
  ASPECT_CARD,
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
  status?: string;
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
const GEN_W = 380;
const GEN_H = 240;

function genGeometry(gen: Node) {
  return {
    left: gen.position.x,
    right: gen.position.x + w(gen, GEN_W),
    centerY: gen.position.y + h(gen, GEN_H) / 2,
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

/** Shared: insert a batch of result nodes + edges as one undo step. */
function insertBatch(genId: string, created: Node[]): void {
  const stamped = created.map((n) => ({ ...n, data: { ...n.data, seq: nextSeq() } }));
  const newEdges = stamped.map((n) => resultEdge(genId, n.id));
  canvasStore.getState().mutate((draft) => ({
    nodes: [...draft.nodes, ...stamped],
    edges: [...draft.edges, ...newEdges],
  }));
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  workPending(created.length, "gen", { nodeId: genId });
}

/** A result card moved in its lifecycle (E3). The canvasId is CAPTURED at run
 *  start — generations outlive tab switches, and reading the store at settle
 *  time would stamp another canvas's id on this card (review S5). */
function announceStatus(canvasId: string | null | undefined, nodeId: string, status: string, genId: string, batchId: string): void {
  if (!canvasId) return;
  eventHub.emit("node.statusChanged", { nodeId, status, genId, batchId }, { canvasId, nodeId });
}

function batchPositions(gen: Node, count: number, card: { w: number; h: number }) {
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

  const card = ASPECT_CARD[aspect];
  const positions = batchPositions(gen, batch, card);
  const batchId = newId("batch");
  // Phase 12 "honest caching": ONE fingerprint per Run click; the check is
  // fire-and-forget (a hint toast) so card insertion stays synchronous.
  const runKey = computeRunKey({ kind: "gen.image", model, testMode: providerRuntime().testMode(), engineMode: getEngineMode(), aspect, prompt, refs: refNodesOf(genId).map(refIdentity) });
  void warnIfDuplicate(runKey, opts?.ctx);
  term.info("gen", `run: ${batch}× image — ${model} · ${aspect} — "${prompt.trim().slice(0, 60)}"`, undefined, opts?.ctx);
  const created: Node[] = positions.map((pos, i) => {
    const data: GenImageData = {
      status: "queued",
      genId,
      batchId,
      prompt,
      model,
      aspect,
      name: resultName(gen, prompt, "image", i),
      picked: false,
    };
    return { id: newId("genimg"), type: "genImage", position: pos, data, width: card.w, height: card.h };
  });
  insertBatch(genId, created);
  const runCanvasId = opts?.ctx?.canvasId ?? canvasStore.getState().id;
  for (const n of created) announceStatus(runCanvasId, n.id, "queued", genId, batchId);

  // ONE job for the whole batch (a ×4 is ONE provider request that comes back as four)
  const settle = runBatchIntoCards({
    genId,
    batchId,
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
      await getStorage().setPoster(blobKey, result.blob);
      primePosterUrl(blobKey, result.blob);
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

/**
 * The fan-in shared by images and videos: one batch job, every card moves to
 * "generating" together, and at settle each card takes its slot of the
 * outcome — ready with its bytes and the provider's identity, or failed with
 * the provider's own reason for that slot; a cancel calms every card. The
 * references the provider uploaded on the way are remembered on their cards
 * (a later run attaches them by id instead of re-uploading).
 */
function runBatchIntoCards(p: {
  genId: string;
  batchId: string;
  runCanvasId: string | null;
  created: Node[];
  ctx?: EventCtx;
  run: (hooks: { ctx: EventCtx; onRun: (runId: string) => void; onStatus: (phase: JobPhase) => void }) => Promise<GenBatchOutcome>;
  store: (n: Node, result: GenImageResult | GenVideoResult) => Promise<CardPatch>;
}): Promise<void> {
  const { genId, batchId, runCanvasId, created } = p;
  const cs = () => canvasStore.getState();
  return (async () => {
    try {
      const outcome = await p.run({
        ctx: { ...p.ctx, nodeId: created[0]?.id },
        onRun: (runId) => created.forEach((n) => cs().updateNodeData(n.id, { runId })), // Phase 12 provenance — a background patch, never a snapshot (C5)
        onStatus: (phase) => {
          if (phase !== "generating") return;
          for (const n of created) {
            cs().updateNodeData(n.id, { status: "generating" });
            announceStatus(runCanvasId, n.id, "generating", genId, batchId);
          }
        },
      });
      for (const [i, n] of created.entries()) {
        const item = outcome.items[i];
        if (item?.ok) {
          try {
            const patch = await p.store(n, item.result);
            cs().updateNodeData(n.id, { status: "ready", ...patch, ...(item.result.provider ? { provider: item.result.provider } : {}) });
            announceStatus(runCanvasId, n.id, "ready", genId, batchId);
          } catch (err) {
            cs().updateNodeData(n.id, { status: "failed", error: errorParts(err).message });
            announceStatus(runCanvasId, n.id, "failed", genId, batchId);
          }
        } else {
          // the provider's own reason for THIS slot (a refused tile, a missing item) — never a blanket message
          cs().updateNodeData(n.id, { status: "failed", error: item?.error ?? "The provider delivered fewer items than requested." });
          announceStatus(runCanvasId, n.id, "failed", genId, batchId);
        }
      }
      for (const r of outcome.refs ?? []) if (r.nodeId && byId(r.nodeId)) cs().updateNodeData(r.nodeId, { provider: r.provider });
    } catch (err) {
      const cancelled = isCancellation(err);
      for (const n of created) {
        if (cancelled) {
          // the user stopped it — a calm state, not a failure: no error text, no snapshot (Phase 4)
          cs().updateNodeData(n.id, { status: "cancelled" });
          announceStatus(runCanvasId, n.id, "cancelled", genId, batchId);
        } else {
          // The queue already error-logged the full detail; the card carries the
          // same code-prefixed short reason so failures read identically on the
          // canvas and in the terminal.
          cs().updateNodeData(n.id, { status: "failed", error: errorParts(err).message });
          announceStatus(runCanvasId, n.id, "failed", genId, batchId);
        }
      }
    } finally {
      for (const n of created) workPending(-1, "gen", { nodeId: n.id });
      // generations tidy themselves: the result tree lays out to the right
      rearrange([genId]);
    }
  })();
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
  const card = ASPECT_CARD[aspect];
  const positions = batchPositions(gen, batch, card);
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
  const created: Node[] = positions.map((pos, i) => {
    const data: GenVideoData = {
      status: "queued",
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
    return { id: newId("genvid"), type: "genVideo", position: pos, data, width: card.w, height: card.h };
  });
  insertBatch(genId, created);
  const runCanvasId = opts?.ctx?.canvasId ?? canvasStore.getState().id;
  for (const n of created) announceStatus(runCanvasId, n.id, "queued", genId, batchId);

  // ONE job for the whole batch; frames mode sends the first / last images, ingredients mode the pile
  const settle = runBatchIntoCards({
    genId,
    batchId,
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
      const blobKey = `genvid:${n.id}`;
      const posterKey = `poster:${blobKey}`;
      await getStorage().setPoster(blobKey, result.blob);
      primePosterUrl(blobKey, result.blob);
      // FP3-0: the provider's thumbnail is proven (decoded) — otherwise the clip's first frame is decoded
      // locally, so a generated video never shows the broken-image glyph until hovered
      const proven = await proveVideoPoster("poster" in result ? result.poster : null, await mediaService.url({ src: "blob", key: blobKey }));
      if (proven.source === "decoded") term.debug("media", `poster for ${n.id}: the provider sent none — decoded the first frame locally`);
      await getStorage().setPoster(posterKey, proven.poster);
      primePosterUrl(posterKey, proven.poster);
      return { blobKey, posterKey, width: proven.width ?? result.width, height: proven.height ?? result.height, avgColor: proven.avgColor ?? result.avgColor };
    },
  });
  if (opts?.instant) await settle;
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
 * (that's what Rearrange asks for); expandUnpicked=true spreads everything.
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
  // "cancelled" is NOT in-flight: it piles like a failed card (ch17 decision 2026-08-29).
  const isKeep = (m: Node) =>
    Boolean(dataOf(m).picked) ||
    Boolean(dataOf(m).liked) ||
    consumedIds.has(m.id) ||
    dataOf(m).status === "generating";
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
  const pos = { x: media.position.x + mediaW + REF_GAP_X, y: centerY - GEN_H / 2 };
  const genId = canvasStore.getState().addGenNode(kind, pos);
  getRf()?.setCenter(pos.x + GEN_W / 2, pos.y + GEN_H / 2, {
    zoom: Math.max(getRf()?.getZoom() ?? 1, 0.9),
    duration: 380,
  });
  useApp.getState().setFocusPrompt(genId);
  return genId;
}

/** "+ → Generate image": new image generator in front, fed by this image. */
export function newGenFromImage(imageNodeId: string): void {
  const genId = placeGenAfter(imageNodeId, "flow.imageGen");
  if (!genId) return;
  canvasStore.getState().mutate(
    (draft) => ({ nodes: draft.nodes, edges: [...draft.edges, refEdge(imageNodeId, genId)] }),
    { snapshot: false },
  );
}

/**
 * "+ → Generate video": new video generator in front. An image lands in the
 * FIRST FRAME slot (frames mode); a video becomes an ingredient on a
 * video-ref-capable model.
 */
export function newVideoFromMedia(mediaNodeId: string): void {
  const media = byId(mediaNodeId);
  if (!media) return;
  const isVideo =
    media.type === "genVideo" || (media.type === "asset" && (media.data as AssetNodeData).kind === "video");
  const genId = placeGenAfter(mediaNodeId, "flow.videoGen");
  if (!genId) return;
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

/* -------------------------------- rearrange -------------------------------- */

/**
 * Rearrange = the tidy button. For every generator the ids touch:
 *   references pile up (♥ liked ones stay expanded in the column)
 *   unused results pile up (picked, ♥ liked and still-generating stay)
 *   sections that would overlap vertically get pushed apart
 * The whole shuffle animates with GSAP and lands as ONE undo step.
 */
export function rearrange(ids: string[]): void {
  const idSet = new Set(ids);
  const genIds = new Set<string>();
  for (const n of nodes()) {
    if (!idSet.has(n.id)) continue;
    if (n.type === "flow.imageGen" || n.type === "flow.videoGen") genIds.add(n.id);
    else if (RESULT_KINDS.includes(n.type ?? "")) genIds.add((n.data as unknown as ResultData).genId);
  }
  for (const e of edges()) {
    if (idSet.has(e.source) && edgeData(e)?.kind === "ref") genIds.add(e.target);
  }
  if (genIds.size === 0) return;

  // Remember where everything starts (for the motion), then take the layout.
  const before = new Map(nodes().map((n) => [n.id, { ...n.position }]));
  canvasStore.getState().snapshot(); // one undo step for the whole shuffle

  for (const genId of genIds) {
    // piling is retired for now: everything expands into clean columns and
    // the section separator guarantees nothing overlaps
    expandRefs(genId);
    for (const b of batchesOf(genId)) curateBatch(genId, b.batchId, true);
  }
  // loose assets (no connections, no gen tree) reflow into a tidy grid so
  // "Rearrange" also untangles plain images stacked on each other
  {
    const st = canvasStore.getState();
    const connected = new Set<string>();
    for (const e of st.edges) {
      connected.add(e.source);
      connected.add(e.target);
    }
    const loose = st.nodes.filter((n) => n.type === "asset" && !connected.has(n.id));
    if (loose.length > 1) {
      const minX = Math.min(...loose.map((n) => n.position.x));
      const minY = Math.min(...loose.map((n) => n.position.y));
      const cols = Math.max(1, Math.ceil(Math.sqrt(loose.length)));
      const cw = Math.max(...loose.map((n) => (typeof n.width === "number" ? n.width : 200))) + 28;
      const ch = Math.max(...loose.map((n) => (typeof n.height === "number" ? n.height : 300))) + 28;
      const sorted = [...loose].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
      canvasStore.getState().mutate(
        (d) => ({
          nodes: d.nodes.map((n) => {
            const i = sorted.findIndex((x) => x.id === n.id);
            if (i < 0) return n;
            return { ...n, position: { x: minX + (i % cols) * cw, y: minY + Math.floor(i / cols) * ch } };
          }),
          edges: d.edges,
        }),
        { snapshot: false },
      );
    }
  }
  const claimed = separateSections([...genIds]);
  layoutNotes(claimed);

  animateToCurrentPositions(before);
}

/** Attached text notes ride with the layout: stacked above their (first)
 *  target whenever that target was part of this rearrange. */
function layoutNotes(claimed: Set<string>): void {
  const noteEdges = edges().filter((e) => edgeData(e)?.kind === "note");
  if (noteEdges.length === 0) return;
  const perTarget = new Map<string, string[]>();
  for (const e of noteEdges) {
    const src = byId(e.source);
    if (src?.type !== "text") continue;
    if (!claimed.has(e.target)) continue;
    const list = perTarget.get(e.target) ?? [];
    if (!list.includes(e.source)) list.push(e.source);
    perTarget.set(e.target, list);
  }
  if (perTarget.size === 0) return;
  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => {
        if (n.type !== "text") return n;
        for (const [targetId, textIds] of perTarget) {
          const at = textIds.indexOf(n.id);
          if (at === -1) continue;
          const target = draft.nodes.find((x) => x.id === targetId);
          if (!target) continue;
          const tw = target.measured?.width ?? (typeof target.width === "number" ? target.width : 200);
          const nh = n.measured?.height ?? 90;
          const nw = n.measured?.width ?? 220;
          return {
            ...n,
            position: {
              x: target.position.x + tw / 2 - nw / 2,
              y: target.position.y - (nh + 26) * (at + 1),
            },
          };
        }
        return n;
      }),
      edges: draft.edges,
    }),
    { snapshot: false },
  );
}

/**
 * Everything OWNED by one generator: itself, its results, and its FREE
 * references (uploads). References that are another generator's results
 * belong to their producer — counting a node in two sections is what made
 * sections drift apart cumulatively on every Rearrange.
 */
function sectionNodeIds(genId: string, claimed: Set<string>): string[] {
  const out = new Set<string>([genId]);
  for (const n of nodes()) {
    if (RESULT_KINDS.includes(n.type ?? "") && (n.data as unknown as ResultData).genId === genId) out.add(n.id);
  }
  for (const e of refEdgesOf(genId)) {
    const src = byId(e.source);
    if (src && !isAnchoredElsewhere(src) && !claimed.has(src.id)) out.add(src.id);
  }
  for (const id of out) claimed.add(id);
  return [...out];
}

/** Push whole sections apart vertically so rearranged content never overlaps. */
function separateSections(genIds: string[]): Set<string> {
  const GAP = 48;
  const claimed = new Set<string>();
  const sections = genIds
    .map((genId) => {
      const memberIds = sectionNodeIds(genId, claimed);
      const members = memberIds.map((id) => byId(id)).filter((n): n is Node => Boolean(n));
      const top = Math.min(...members.map((n) => n.position.y));
      const bottom = Math.max(...members.map((n) => n.position.y + h(n, 300)));
      const left = Math.min(...members.map((n) => n.position.x));
      const right = Math.max(...members.map((n) => n.position.x + w(n, 200)));
      return { memberIds, top, bottom, left, right };
    })
    .sort((a, b) => a.top - b.top);

  for (let i = 1; i < sections.length; i++) {
    const cur = sections[i];
    let shift = 0;
    for (let j = 0; j < i; j++) {
      const prev = sections[j];
      const overlapsX = cur.left < prev.right + GAP && cur.right > prev.left - GAP;
      if (!overlapsX) continue;
      const needed = prev.bottom + GAP - (cur.top + shift);
      if (needed > 0) shift += needed;
    }
    if (shift > 0) {
      const ids = new Set(cur.memberIds);
      canvasStore.getState().mutate(
        (draft) => ({
          nodes: draft.nodes.map((n) => (ids.has(n.id) ? { ...n, position: { x: n.position.x, y: n.position.y + shift } } : n)),
          edges: draft.edges,
        }),
        { snapshot: false },
      );
      cur.top += shift;
      cur.bottom += shift;
    }
  }
  return claimed;
}

let rearrangeTween: gsap.core.Tween | null = null;

/** Tween every moved node from `before` to where the layout just put it. */
function animateToCurrentPositions(before: Map<string, { x: number; y: number }>): void {
  rearrangeTween?.kill();
  rearrangeTween = null;
  // No DOM (tests) or reduced motion → the layout already landed; just keep it.
  if (typeof document === "undefined") return;
  const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) return;
  const finals = new Map<string, { x: number; y: number }>();
  for (const n of nodes()) {
    const from = before.get(n.id);
    if (from && (Math.abs(from.x - n.position.x) > 0.5 || Math.abs(from.y - n.position.y) > 0.5)) {
      finals.set(n.id, { ...n.position });
    }
  }
  if (finals.size === 0) return;
  // reset to the starting spots, then tween a progress value to the targets
  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => (finals.has(n.id) ? { ...n, position: before.get(n.id)! } : n)),
      edges: draft.edges,
    }),
    { snapshot: false },
  );
  const proxy = { t: 0 };
  rearrangeTween = gsap.to(proxy, {
    t: 1,
    duration: 0.45,
    ease: "power3.inOut",
    onUpdate: () => {
      canvasStore.getState().mutate(
        (draft) => ({
          nodes: draft.nodes.map((n) => {
            const to = finals.get(n.id);
            if (!to) return n;
            const from = before.get(n.id)!;
            return {
              ...n,
              position: { x: from.x + (to.x - from.x) * proxy.t, y: from.y + (to.y - from.y) * proxy.t },
            };
          }),
          edges: draft.edges,
        }),
        { snapshot: false },
      );
    },
  });
}
