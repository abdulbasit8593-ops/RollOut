/**
 * The pipeline: "Build canvases" turns a structured document into two
 * generation canvases inside the same project —
 *
 *   "{doc} · UGC"      one video generator per line, its prompt fully
 *                      composed (master prompt + He/She says + spoken line
 *                      with extras), duration and model taken from the line
 *   "{doc} · B-Rolls"  per b-roll mark: the assigned clip as a video asset,
 *                      or an image generator seeded with the marked text
 *
 * Rebuildable: nodes are stamped with their line/mark id, so pressing the
 * button again updates prompts and settings in place, adds nodes for new
 * lines, and removes ones whose line is gone — while your hand-arranged
 * positions and any generated results survive.
 */
import type { Node } from "@xyflow/react";
import { getStorage } from "../storage/storage";
import { onCanvasLane } from "../state/canvasLane";
import { migrateDoc } from "../storage/migrations";
import { SCHEMA_VERSION, type CanvasDoc, type VideoModelId } from "../types";
import { newId } from "../utils/ids";
import { canvasStore } from "../state/canvasStore";
import { createNode } from "../canvas/createNode";
import { refreshTabs, saveNow } from "../state/controller";
import { libraryAccess } from "../state/libraryAccess"; // FP1-6: the Library is a plugin — Documents reads it through the seam
import type { LibraryItem, LibraryRoot } from "../kernel/protocol/libraryTypes";
import { log } from "../plugins/terminal/store";
import { linePrompt, lineSpokenText } from "./docsCore";
import { defaultImageModelId, defaultVideoModelId } from "../plugins/gen-kit/catalog";
import { generatorTypeId } from "../plugins/gen-kit/nodeTypes";
import type { DocEntry, DocModel } from "./types";

// F15: creation sites never spell a generator type id or a model id — the
// factory registration answers both. Read lazily (build runs from a user
// action, long after the provider plugin armed); "" with no provider so an
// UNTYPED node can never accidentally match the undefined-vs-undefined case.
const videoGenType = () => generatorTypeId("video") ?? "";
const imageGenType = () => generatorTypeId("image") ?? "";

/** A document that says "omni" wants Omni Flash; anything else is the one default (P6.3b). */
export function docVideoModel(m: DocModel): VideoModelId {
  return m === "omni" ? "omni-flash" : defaultVideoModelId();
}

export interface UgcSpec {
  lineId: string;
  label: string;
  /** the spoken line, for result naming: "P1-L1 - First, apples." */
  lineText: string;
  prompt: string;
  durationSec: number;
  videoModel: VideoModelId;
}

export function ugcSpecs(doc: DocEntry): UgcSpec[] {
  const mp = doc.masterPrompts[0];
  const out: UgcSpec[] = [];
  let hooks = 0;
  let paras = 0;
  for (const group of doc.groups) {
    const tag = group.kind === "hook" ? `H${++hooks}` : `P${++paras}`;
    group.lines.forEach((line, i) => {
      out.push({
        lineId: line.id,
        label: `${tag}-L${i + 1}`,
        lineText: lineSpokenText(line),
        prompt: linePrompt(mp, lineSpokenText(line)),
        durationSec: line.durationSec,
        videoModel: docVideoModel(line.model),
      });
    });
  }
  return out;
}

export type BrollSpec =
  | { kind: "clip"; markId: string; mediaKind?: "video" | "image" | "audio"; name: string; path: string; blobKey?: string; posterKey?: string; durationSec?: number; width?: number; height?: number }
  | { kind: "gen"; markId: string; prompt: string };

function itemAbsPath(item: LibraryItem, roots: LibraryRoot[]): string {
  for (const loc of item.locations) {
    if (!roots.some((r) => r.id === loc.rootId)) continue;
    if (loc.absPath) return loc.absPath;
  }
  return "";
}

export function brollSpecs(doc: DocEntry, items: Record<string, LibraryItem>, roots: LibraryRoot[] = []): BrollSpec[] {
  const out: BrollSpec[] = [];
  for (const group of doc.groups)
    for (const line of group.lines)
      for (const mark of line.brolls) {
        const item = mark.clip ? items[mark.clip.itemId] : undefined;
        if (mark.clip && item) {
          out.push({
            kind: "clip",
            markId: mark.id,
            mediaKind: (item.mediaKind ?? "video") as "video" | "image" | "audio",
            name: item.name,
            path: itemAbsPath(item, roots),
            blobKey: item.mediaBlobKey,
            posterKey: item.posterKey,
            durationSec: item.durationSec,
            width: item.width,
            height: item.height,
          });
        } else {
          out.push({ kind: "gen", markId: mark.id, prompt: mark.text });
        }
      }
  return out;
}


/** Formula positions can land on kept nodes — nudge down-right until free. */
function freeSpot(pos: { x: number; y: number }, nodes: Node[]): { x: number; y: number } {
  let p = { ...pos };
  for (let i = 0; i < 16; i++) {
    if (!nodes.some((n) => Math.abs(n.position.x - p.x) < 30 && Math.abs(n.position.y - p.y) < 30)) return p;
    p = { x: p.x + 36, y: p.y + 36 };
  }
  return p;
}

/* ------------------------------ reconciliation ----------------------------- */

/** Reconcile the UGC canvas with the document's line specs (exported for the node-standard sizes test). */
export function reconcileUgc(existing: Node[], specs: UgcSpec[]): { nodes: Node[]; added: number; updated: number; removed: number } {
  const byStamp = new Map<string, Node>();
  for (const n of existing) {
    const st = (n.data as { lineId?: string }).lineId;
    if (n.type === videoGenType() && st) byStamp.set(st, n);
  }
  const specIds = new Set(specs.map((sp) => sp.lineId));
  let added = 0;
  let updated = 0;
  const kept = existing.filter((n) => {
    const st = (n.data as { lineId?: string }).lineId;
    return !(n.type === videoGenType() && st && !specIds.has(st));
  });
  const removed = existing.length - kept.length;
  const next = kept.map((n) => {
    const st = (n.data as { lineId?: string }).lineId;
    if (n.type !== videoGenType() || !st) return n;
    const sp = specs.find((x) => x.lineId === st)!;
    const d = n.data as { prompt?: string; durationSec?: number; videoModel?: string };
    const changed = d.prompt !== sp.prompt || d.durationSec !== sp.durationSec || d.videoModel !== sp.videoModel;
    if (!changed) return n; // untouched lines stay byte-identical on the canvas
    updated++;
    return { ...n, data: { ...n.data, prompt: sp.prompt, durationSec: sp.durationSec, videoModel: sp.videoModel, mode: "frames", label: sp.label, lineText: sp.lineText } };
  });
  specs.forEach((sp, i) => {
    if (byStamp.has(sp.lineId)) return;
    added++;
    // one column on the far left; every gen's result tree grows rightward (the box is the manifest's — createNode, F3)
    next.push(
      createNode(videoGenType(), freeSpot({ x: 90, y: 90 + i * 360 }, next), { prompt: sp.prompt, videoModel: sp.videoModel, mode: "frames", durationSec: sp.durationSec, batch: 1, lineId: sp.lineId, label: sp.label, lineText: sp.lineText }),
    );
  });
  return { nodes: next, added, updated, removed };
}

/** Reconcile the B-Rolls canvas with the document's clip specs (exported for the node-standard sizes test). */
export function reconcileBroll(existing: Node[], specs: BrollSpec[]): { nodes: Node[]; added: number; updated: number; removed: number } {
  const byStamp = new Map<string, Node>();
  for (const n of existing) {
    const st = (n.data as { markId?: string }).markId;
    if (st) byStamp.set(st, n);
  }
  const specIds = new Set(specs.map((sp) => sp.markId));
  let added = 0;
  let updated = 0;
  const kept = existing.filter((n) => {
    const st = (n.data as { markId?: string }).markId;
    return !(st && !specIds.has(st));
  });
  const removed = existing.length - kept.length;
  const next = kept.map((n) => {
    const st = (n.data as { markId?: string }).markId;
    if (!st) return n;
    const sp = specs.find((x) => x.markId === st)!;
    if (sp.kind === "gen" && n.type === imageGenType()) {
      const d = n.data as { prompt?: string };
      if (d.prompt === sp.prompt) return n;
      updated++;
      return { ...n, data: { ...n.data, prompt: sp.prompt } };
    }
    if (sp.kind === "clip" && n.type === "asset") {
      const d = n.data as { path?: string; name?: string };
      if (d.path === sp.path && d.name === sp.name) return n;
      updated++;
      return { ...n, data: { ...n.data, path: sp.path, blobKey: sp.blobKey, posterKey: sp.posterKey, name: sp.name } };
    }
    // clip↔gen flips: drop and re-add below
    byStamp.delete(st);
    return null;
  });
  const flat = next.filter((n): n is Node => n !== null);
  const flippedRemovals = next.length - flat.length;
  specs.forEach((sp, i) => {
    if (byStamp.has(sp.markId)) return;
    added++;
    const position = freeSpot({ x: 90, y: 90 + i * 380 }, flat);
    if (sp.kind === "gen") {
      flat.push(createNode(imageGenType(), position, { prompt: sp.prompt, model: defaultImageModelId(), aspect: "9:16", batch: 1, markId: sp.markId }));
    } else {
      // a media card whose box is its manifest's (createNode — F2a)
      flat.push(
        createNode("asset", position, {
          kind: sp.mediaKind ?? "video",
          name: sp.name,
          path: sp.path,
          blobKey: sp.blobKey,
          posterKey: sp.posterKey,
          durationSec: sp.durationSec,
          width: sp.width,
          height: sp.height,
          markId: sp.markId,
        }),
      );
    }
  });
  return { nodes: flat, added, updated, removed: removed + flippedRemovals };
}

/* --------------------------------- driver ---------------------------------- */

async function upsertCanvas(
  doc: DocEntry,
  suffix: string,
  reconcile: (existing: Node[]) => { nodes: Node[]; added: number; updated: number; removed: number },
): Promise<{ id: string; live: boolean; added: number; updated: number; removed: number }> {
  const storage = getStorage();
  const name = `${doc.name} · ${suffix}`;
  const metas = await storage.listCanvases();
  // a canvas drawn from a plan is the plan builder's, never this builder's — even when it carries the same name
  const meta = metas.find((m) => m.projectId === doc.projectId && m.name === name && !m.derivedFrom);

  // the target may be the canvas that's open right now — edit it live
  const editLive = async (id: string) => {
    const r = reconcile(canvasStore.getState().nodes);
    canvasStore.getState().mutate((d) => ({ nodes: r.nodes, edges: d.edges }));
    await saveNow();
    return { id, live: true, added: r.added, updated: r.updated, removed: r.removed };
  };
  if (meta && canvasStore.getState().id === meta.id) return editLive(meta.id);

  // route stored canvases through the same funnel openCanvas uses, so a
  // "Build canvases" re-save carries the current stamp + normalizations.
  // C6: the load and the save run in the canvas lane (a settle for that canvas cannot land in between);
  // a canvas that opened while the lane was busy is edited live instead (saveNow runs OUTSIDE the lane)
  const stored = await onCanvasLane(async () => {
    if (meta && canvasStore.getState().id === meta.id) return null;
    const target: CanvasDoc = meta
      ? migrateDoc((await storage.loadCanvas(meta.id))!)
      : {
          schemaVersion: SCHEMA_VERSION,
          id: newId("canvas"),
          name,
          projectId: doc.projectId,
          viewport: { x: 0, y: 0, zoom: 0.8 },
          nodes: [],
          edges: [],
          updatedAt: Date.now(),
        };
    const r = reconcile(target.nodes as Node[]);
    await storage.saveCanvas({ ...target, nodes: r.nodes, updatedAt: Date.now() });
    return { target, r };
  });
  if (!stored) return editLive(meta!.id);
  const { target, r } = stored;
  if (!meta) {
    const index = await storage.getIndex();
    await storage.setIndex({ ...index, order: [...index.order, target.id] });
  }
  return { id: target.id, live: false, added: r.added, updated: r.updated, removed: r.removed };
}

export interface BuiltCanvas {
  id: string;
  name: string;
  /** true when the target was the open canvas (edited through the store, undoable) */
  live: boolean;
  added: number;
  updated: number;
  removed: number;
}
export interface BuildReport {
  summary: string;
  canvases: BuiltCanvas[];
}

/** Build/refresh the UGC and B-Rolls canvases and say which canvases were touched (Phase 2: per-canvas events). */
export async function buildDocCanvasesReport(doc: DocEntry): Promise<BuildReport> {
  const lib = libraryAccess().store.getState();
  await lib.init(); // the plugin's store is lazy — an agent may build canvases before the Library tab ever mounted
  const items = libraryAccess().store.getState().items;
  const ugc = await upsertCanvas(doc, "UGC", (ex) => reconcileUgc(ex, ugcSpecs(doc)));
  const roots = libraryAccess().store.getState().roots;
  const broll = await upsertCanvas(doc, "B-Rolls", (ex) => reconcileBroll(ex, brollSpecs(doc, items, roots)));
  await refreshTabs(); // without this the new canvases exist but stay invisible
  const summary =
    `UGC: +${ugc.added} ~${ugc.updated} −${ugc.removed} · ` +
    `B-Rolls: +${broll.added} ~${broll.updated} −${broll.removed}`;
  log("build", `"${doc.name}" → ${summary}`);
  return {
    summary,
    canvases: [
      { name: `${doc.name} · UGC`, ...ugc },
      { name: `${doc.name} · B-Rolls`, ...broll },
    ],
  };
}

export async function buildDocCanvases(doc: DocEntry): Promise<string> {
  return (await buildDocCanvasesReport(doc)).summary;
}
