/**
 * graph.get: the COMPACT agent view of a canvas — whitelisted data fields per
 * node type, no React Flow internals, ids for edges. Pure: nodes/edges in,
 * plain JSON out (assertPayloadSerializable passes on it).
 */
import type { Edge, Node, Viewport } from "@xyflow/react";
import type { CompactGraph } from "./schemas";
import { displayName } from "../canvas/displayName";

// FP1-2: `name` (the override), `trim`/`speed`/`mediaDurationSec` (video edits) joined the whitelists; FP1-3: `adjust` (the grade) on media nodes
const WHITELIST: Record<string, readonly string[]> = {
  asset: ["kind", "name", "status", "durationSec", "mediaDurationSec", "trim", "speed", "adjust", "width", "height", "libraryItemId", "origin", "ephemeral", "frameClone", "liked", "error"],
  // v6 (FP1-1): the generator types renamed — the whitelist keys are CANONICAL
  // ids (a pre-migration doc is rewritten at load, so old ids never reach here)
  "flow.imageGen": ["name", "prompt", "model", "aspect", "batch", "refsCollapsed", "lineId", "markId", "label"],
  "flow.videoGen": ["name", "prompt", "videoModel", "mode", "durationSec", "batch", "refsCollapsed", "lineId", "markId", "label"],
  genImage: ["status", "error", "genId", "batchId", "runId", "prompt", "model", "aspect", "name", "adjust", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "width", "height"],
  genVideo: ["status", "error", "genId", "batchId", "runId", "prompt", "videoModel", "durationSec", "mediaDurationSec", "trim", "speed", "adjust", "aspect", "mode", "name", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "posterKey", "width", "height"],
  text: ["name", "text"],
};

// one id → node map per call (a result card's display name looks up its parent; 500 cards must not mean 500 scans)
const indexCache = new WeakMap<Node[], Map<string, Node>>();
function nodeIndex(nodes: Node[]): Map<string, Node> {
  let m = indexCache.get(nodes);
  if (!m) {
    m = new Map(nodes.map((n) => [n.id, n]));
    indexCache.set(nodes, m);
  }
  return m;
}

export function compactGraph(
  nodes: Node[],
  edges: Edge[],
  meta: { canvasId: string | null; name: string; rev: number; viewport?: Viewport },
): CompactGraph {
  return {
    canvasId: meta.canvasId,
    name: meta.name,
    rev: meta.rev,
    viewport: meta.viewport ? { x: meta.viewport.x, y: meta.viewport.y, zoom: meta.viewport.zoom } : { x: 0, y: 0, zoom: 1 },
    nodes: nodes.map((n) => {
      const byId = nodeIndex(nodes);
      const keep = WHITELIST[n.type ?? ""] ?? [];
      const src = n.data as Record<string, unknown>;
      const data: Record<string, unknown> = {};
      for (const k of keep) if (src[k] !== undefined) data[k] = src[k];
      const width = n.measured?.width ?? (typeof n.width === "number" ? n.width : undefined);
      const height = n.measured?.height ?? (typeof n.height === "number" ? n.height : undefined);
      return {
        id: n.id,
        type: n.type ?? "unknown",
        position: { x: n.position.x, y: n.position.y },
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(n.selected ? { selected: true } : {}),
        displayName: displayName({ id: n.id, type: n.type, data: src }, (id) => byId.get(id)).text,
        data,
      };
    }),
    edges: edges.map((e) => {
      const d = (e.data ?? {}) as { kind?: string; slot?: string };
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        ...(d.kind ? { kind: d.kind } : {}),
        ...(d.slot ? { slot: d.slot } : {}),
      };
    }),
  };
}
