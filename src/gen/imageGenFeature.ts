/**
 * Everything the image-generation module DOES lives here (the components only
 * render and call in). Responsibilities:
 *
 *   generateImages()   Run button → N "Generating…" cards → placeholder renders
 *   addRefUploads()    blue button → upload images as references
 *   togglePick()       curate a batch: picked stay blue, unpicked grey + pile up
 *   expand/collapse    piles for references and unpicked results
 *   deleteUnpicked()   right-click a grey pile → remove those images
 *   newGenFromImage()  + button → fresh generator fed by this image
 *   sendToVideo()      + button → connect this image into a video node
 *
 * The layout is self-managing: every state change above re-runs the pure
 * position math in canvas/autoLayout.ts. Users never hand-arrange this graph.
 */
import type { Edge, Node } from "@xyflow/react";
import { canvasStore, onEdgeCreated } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { getRf } from "../canvas/rfInstance";
import {
  batchColumnX,
  columnLayout,
  REF_GAP_X,
  stackLayout,
  type Sized,
} from "../canvas/autoLayout";
import { refEdge, resultEdge } from "../canvas/edgeRules";
import { generateImage } from "./engine";
import { ASPECT_CARD, DEFAULT_ASPECT, DEFAULT_BATCH, DEFAULT_MODEL } from "./models";
import { getStorage } from "../storage/storage";
import { primePosterUrl } from "../media/posterUrls";
import { enqueueProbe } from "../state/controller";
import { pickMediaFiles } from "../platform/platform";
import { kindFromName } from "../utils/format";
import { newId } from "../utils/ids";
import type { Aspect, Batch, FlowEdgeData, GenImageData, GenNodeData, ModelId } from "../types";

/* ------------------------------ small helpers ------------------------------ */

const nodes = () => canvasStore.getState().nodes;
const edges = () => canvasStore.getState().edges;
const byId = (id: string) => nodes().find((n) => n.id === id);

function w(n: Node, fallback: number): number {
  return n.measured?.width ?? (typeof n.width === "number" ? n.width : fallback);
}
function h(n: Node, fallback: number): number {
  return n.measured?.height ?? (typeof n.height === "number" ? n.height : fallback);
}
const GEN_W = 320;
const GEN_H = 240;

function genGeometry(gen: Node) {
  return {
    left: gen.position.x,
    right: gen.position.x + w(gen, GEN_W),
    centerY: gen.position.y + h(gen, GEN_H) / 2,
  };
}

/** edges feeding a generator's blue ref input */
function refEdgesOf(genId: string): Edge[] {
  return edges().filter((e) => e.target === genId && (e.data as FlowEdgeData | undefined)?.kind === "ref");
}
export function refNodesOf(genId: string): Node[] {
  const ids = refEdgesOf(genId).map((e) => e.source);
  return nodes().filter((n) => ids.includes(n.id));
}

/** a generator's result images, grouped by batch in creation order */
function batchesOf(genId: string): { batchId: string; members: Node[] }[] {
  const out: { batchId: string; members: Node[] }[] = [];
  for (const n of nodes()) {
    if (n.type !== "genImage") continue;
    const d = n.data as GenImageData;
    if (d.genId !== genId) continue;
    let g = out.find((b) => b.batchId === d.batchId);
    if (!g) {
      g = { batchId: d.batchId, members: [] };
      out.push(g);
    }
    g.members.push(n);
  }
  return out;
}

/* ------------------------------ generation ------------------------------ */

export async function generateImages(genId: string, opts?: { instant?: boolean }): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const gd = gen.data as GenNodeData;
  const model: ModelId = gd.model ?? DEFAULT_MODEL;
  const aspect: Aspect = gd.aspect ?? DEFAULT_ASPECT;
  const batch: Batch = gd.batch ?? DEFAULT_BATCH;
  const prompt = gd.prompt ?? "";

  const card = ASPECT_CARD[aspect];
  const geo = genGeometry(gen);
  const batchIndex = batchesOf(genId).length;
  const colX = batchColumnX(geo.right, batchIndex, card.w);
  const positions = columnLayout(
    Array.from({ length: batch }, () => ({ w: card.w, h: card.h })),
    geo.centerY,
    { leftEdgeX: colX },
  );

  const batchId = newId("batch");
  const created: Node[] = positions.map((pos, i) => {
    const data: GenImageData = {
      status: "generating",
      genId,
      batchId,
      prompt,
      model,
      aspect,
      name: prompt.trim() ? prompt.trim().slice(0, 26) : `image ${i + 1}`,
      picked: false,
    };
    return { id: newId("genimg"), type: "genImage", position: pos, data, width: card.w, height: card.h };
  });
  const newEdges = created.map((n) => resultEdge(genId, n.id));

  canvasStore.getState().mutate((draft) => ({
    nodes: [...draft.nodes, ...created],
    edges: [...draft.edges, ...newEdges],
  }));

  // Once a generation starts, 2+ references tidy themselves into a pile.
  if (refNodesOf(genId).length >= 2) collapseRefs(genId);

  useApp.getState().bumpQueue(created.length);
  const jobs = created.map(async (n, i) => {
    try {
      const result = await generateImage({ prompt, model, aspect, seed: Date.now() % 100000 + i * 977 });
      const blobKey = `genimg:${n.id}`;
      await getStorage().setPoster(blobKey, result.blob);
      primePosterUrl(blobKey, result.blob);
      canvasStore.getState().updateNodeData(n.id, {
        status: "ready",
        blobKey,
        width: result.width,
        height: result.height,
        avgColor: result.avgColor,
      });
    } finally {
      useApp.getState().bumpQueue(-1);
    }
  });
  if (opts?.instant) await Promise.all(jobs);
  else void Promise.all(jobs);
}

/* --------------------------- reference handling --------------------------- */

/** Lay the references out as an expanded column hugging the generator's left. */
export function expandRefs(genId: string): void {
  const gen = byId(genId);
  if (!gen) return;
  const members = refNodesOf(genId);
  const geo = genGeometry(gen);
  const sizes: Sized[] = members.map((m) => ({ w: w(m, 176), h: h(m, 310) }));
  const positions = columnLayout(sizes, geo.centerY, { rightEdgeX: geo.left - REF_GAP_X });
  const memberIds = new Set(members.map((m) => m.id));
  const edgeIds = new Set(refEdgesOf(genId).map((e) => e.id));

  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) =>
        memberIds.has(n.id)
          ? { ...n, position: positions[members.findIndex((m) => m.id === n.id)], zIndex: 0, data: { ...n.data, stacked: false } }
          : n.id === genId
            ? { ...n, data: { ...n.data, refsCollapsed: false } }
            : n,
      ),
      edges: draft.edges.map((e) =>
        edgeIds.has(e.id) ? { ...e, hidden: false, data: { ...e.data, countLabel: undefined } } : e,
      ),
    }),
    { snapshot: false },
  );
}

/** Pile the references into a cascade; one visible edge carries the count. */
export function collapseRefs(genId: string): void {
  const gen = byId(genId);
  if (!gen) return;
  const members = refNodesOf(genId);
  if (members.length < 2) return;
  const geo = genGeometry(gen);
  const topSize = { w: w(members[0], 176), h: h(members[0], 310) };
  const anchor = { x: geo.left - REF_GAP_X - topSize.w - 24, y: geo.centerY - topSize.h / 2 - 20 };
  const positions = stackLayout(members.length, anchor);
  const refEds = refEdgesOf(genId);
  const topMemberId = members[members.length - 1].id;

  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => {
        const at = members.findIndex((m) => m.id === n.id);
        if (at !== -1) return { ...n, position: positions[at], zIndex: 10 + at, data: { ...n.data, stacked: true } };
        if (n.id === genId) return { ...n, data: { ...n.data, refsCollapsed: true } };
        return n;
      }),
      edges: draft.edges.map((e) => {
        if (!refEds.some((r) => r.id === e.id)) return e;
        const isTop = e.source === topMemberId;
        return {
          ...e,
          hidden: !isTop,
          data: { ...e.data, countLabel: isTop ? members.length : undefined },
        };
      }),
    }),
    { snapshot: false },
  );
}

/** Blue button: upload image files and wire them in as references. */
export async function addRefUploads(genId: string): Promise<void> {
  const gen = byId(genId);
  if (!gen) return;
  const picked = await pickMediaFiles();
  const images = picked.filter((f) => kindFromName(f.name) === "image");
  const skipped = picked.length - images.length;
  if (skipped > 0) useApp.getState().toast(`${skipped} non-image file${skipped === 1 ? "" : "s"} skipped`);
  if (images.length === 0) return;

  // Compute the full expanded column (existing refs + the new ones).
  const existing = refNodesOf(genId);
  const geo = genGeometry(gen);
  const sizes: Sized[] = [
    ...existing.map((m) => ({ w: w(m, 176), h: h(m, 310) })),
    ...images.map(() => ({ w: 172, h: 330 })),
  ];
  const positions = columnLayout(sizes, geo.centerY, { rightEdgeX: geo.left - REF_GAP_X });

  // Reposition existing refs into the top of the column.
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
    .addAssetPlaceholders(images, { x: 0, y: 0 }, positions.slice(existing.length));
  const newEdges = created.map((c) => refEdge(c.nodeId, genId));
  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) =>
        created.some((c) => c.nodeId === n.id) ? { ...n, data: { ...n.data, origin: "uploaded" } } : n,
      ),
      edges: [...draft.edges.map((e) => ({ ...e, hidden: false, data: { ...e.data, countLabel: undefined } })), ...newEdges],
    }),
    { snapshot: false },
  );
  canvasStore.getState().updateNodeData(genId, { refsCollapsed: false });
  useApp.getState().bumpQueue(created.length);
  enqueueProbe(created);
}

/* ----------------------------- batch curation ----------------------------- */

function toneFor(picked: boolean, anyPicked: boolean): FlowEdgeData["tone"] {
  if (!anyPicked) return "normal";
  return picked ? "accent" : "dim";
}

/** Recompute a batch's layout + edge styling from its picked flags. */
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

  const anyPicked = members.some((m) => (m.data as GenImageData).picked);
  const pickedMembers = members.filter((m) => (m.data as GenImageData).picked);
  const unpicked = members.filter((m) => !(m.data as GenImageData).picked);
  const collapseThem = anyPicked && !expandUnpicked && unpicked.length > 0;

  // Positions ------------------------------------------------------------
  const updates = new Map<string, { position: { x: number; y: number }; zIndex: number; stacked: boolean }>();
  if (!collapseThem) {
    // one column, creation order (picked or not)
    const sizes = members.map((m) => ({ w: w(m, 200), h: h(m, 300) }));
    const positions = columnLayout(sizes, geo.centerY, { leftEdgeX: colX });
    members.forEach((m, i) => updates.set(m.id, { position: positions[i], zIndex: 0, stacked: false }));
  } else {
    // picked column + a grey pile beneath it
    const pickedSizes = pickedMembers.map((m) => ({ w: w(m, 200), h: h(m, 300) }));
    const pickedPositions = columnLayout(pickedSizes, geo.centerY, { leftEdgeX: colX });
    pickedMembers.forEach((m, i) => updates.set(m.id, { position: pickedPositions[i], zIndex: 0, stacked: false }));
    const columnBottom =
      pickedPositions.length > 0
        ? Math.max(...pickedPositions.map((p, i) => p.y + pickedSizes[i].h))
        : geo.centerY;
    const pile = stackLayout(unpicked.length, { x: colX + 26, y: columnBottom + 56 });
    unpicked.forEach((m, i) => updates.set(m.id, { position: pile[i], zIndex: 10 + i, stacked: true }));
  }

  // Edge styling ----------------------------------------------------------
  const topPileId = collapseThem ? unpicked[unpicked.length - 1]?.id : undefined;
  const memberEdge = (e: Edge) =>
    e.source === genId && members.some((m) => m.id === e.target) && (e.data as FlowEdgeData | undefined)?.kind === "result";

  canvasStore.getState().mutate(
    (draft) => ({
      nodes: draft.nodes.map((n) => {
        const u = updates.get(n.id);
        if (!u) return n;
        const d = n.data as GenImageData;
        return {
          ...n,
          position: u.position,
          zIndex: u.zIndex,
          data: { ...d, stacked: u.stacked, dimmed: anyPicked && !d.picked },
        };
      }),
      edges: draft.edges.map((e) => {
        if (!memberEdge(e)) return e;
        const target = members.find((m) => m.id === e.target)!;
        const picked = Boolean((target.data as GenImageData).picked);
        const inPile = collapseThem && !picked;
        const isTop = e.target === topPileId;
        return {
          ...e,
          hidden: inPile && !isTop,
          data: {
            ...e.data,
            tone: toneFor(picked, anyPicked),
            countLabel: isTop && inPile ? unpicked.length : undefined,
          },
        };
      }),
    }),
    { snapshot: false },
  );
}

export function togglePick(nodeId: string): void {
  const node = byId(nodeId);
  if (!node || node.type !== "genImage") return;
  const d = node.data as GenImageData;
  canvasStore.getState().updateNodeData(nodeId, { picked: !d.picked });
  curateBatch(d.genId, d.batchId);
}

export function expandBatch(genId: string, batchId: string): void {
  curateBatch(genId, batchId, true);
}
export function recollapseBatch(genId: string, batchId: string): void {
  curateBatch(genId, batchId, false);
}

/** Right-click a grey pile → remove the images nobody picked. */
export function deleteUnpicked(genId: string, batchId: string): void {
  const group = batchesOf(genId).find((b) => b.batchId === batchId);
  if (!group) return;
  const doomed = new Set(group.members.filter((m) => !(m.data as GenImageData).picked).map((m) => m.id));
  if (doomed.size === 0) return;
  canvasStore.getState().mutate((draft) => ({
    nodes: draft.nodes.filter((n) => !doomed.has(n.id)),
    edges: draft.edges.filter((e) => !doomed.has(e.source) && !doomed.has(e.target)),
  }));
  useApp.getState().toast(`Deleted ${doomed.size} unselected image${doomed.size === 1 ? "" : "s"}`);
  curateBatch(genId, batchId);
}

/** Clicking any card in a pile opens that pile back up. */
export function expandStackFor(nodeId: string): void {
  const node = byId(nodeId);
  if (!node) return;
  // A hidden ref edge from this node means it's sitting in a reference pile.
  const hiddenRef = edges().find(
    (e) => e.source === nodeId && (e.data as FlowEdgeData | undefined)?.kind === "ref" && (e.hidden || (e.data as FlowEdgeData).countLabel),
  );
  if (hiddenRef) {
    expandRefs(hiddenRef.target);
    return;
  }
  if (node.type === "genImage") {
    const d = node.data as GenImageData;
    expandBatch(d.genId, d.batchId);
  }
}

/* ------------------------------- + button -------------------------------- */

/** "+ → Generate image": new generator in front, fed by this image. */
export function newGenFromImage(imageNodeId: string): void {
  const img = byId(imageNodeId);
  if (!img) return;
  const imgW = w(img, 200);
  const imgCenterY = img.position.y + h(img, 300) / 2;
  const pos = { x: img.position.x + imgW + REF_GAP_X, y: imgCenterY - GEN_H / 2 };
  const genId = canvasStore.getState().addGenNode("imageGen", pos);
  canvasStore.getState().mutate(
    (draft) => ({ nodes: draft.nodes, edges: [...draft.edges, refEdge(imageNodeId, genId)] }),
    { snapshot: false },
  );
  // Camera glides to the new generator and its prompt box takes focus.
  getRf()?.setCenter(pos.x + GEN_W / 2, pos.y + GEN_H / 2, {
    zoom: Math.max(getRf()?.getZoom() ?? 1, 0.9),
    duration: 380,
  });
  useApp.getState().setFocusPrompt(genId);
}

/** "+ → Generate video": wire this image into a video node (create if none). */
export function sendToVideo(imageNodeId: string): void {
  const img = byId(imageNodeId);
  if (!img) return;
  let video = nodes().find((n) => n.type === "videoGen");
  if (!video) {
    const pos = { x: img.position.x + w(img, 200) + 150, y: img.position.y - 40 };
    const id = canvasStore.getState().addGenNode("videoGen", pos);
    video = byId(id);
  }
  if (!video) return;
  const already = edges().some((e) => e.source === imageNodeId && e.target === video.id);
  if (!already) {
    const data: FlowEdgeData = { kind: "link", deletable: true, tone: "normal" };
    canvasStore.getState().mutate((draft) => ({
      nodes: draft.nodes,
      edges: [
        ...draft.edges,
        { id: newId("edge"), type: "flow", source: imageNodeId, sourceHandle: "out", target: video.id, targetHandle: "in", data },
      ],
    }));
  }
  useApp.getState().toast("Connected to the video node");
}

/* --------------------- react to hand-drawn connections -------------------- */

onEdgeCreated((edge) => {
  const kind = (edge.data as FlowEdgeData | undefined)?.kind;
  if (kind !== "ref") return;
  // Self-managing layout: a new reference joins the column (or the pile).
  const gen = byId(edge.target);
  const collapsed = Boolean((gen?.data as GenNodeData | undefined)?.refsCollapsed);
  if (collapsed && refNodesOf(edge.target).length >= 2) collapseRefs(edge.target);
  else expandRefs(edge.target);
});
