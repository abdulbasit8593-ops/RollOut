/**
 * graph.get: the COMPACT agent view of a canvas — whitelisted data fields per
 * node type, no React Flow internals, ids for edges. Pure: nodes/edges in,
 * plain JSON out (assertPayloadSerializable passes on it); the live runs are
 * INJECTED (`GraphRuns` — the run registry in the app, none in a test).
 *
 * Status is DERIVED, never the raw `data.status` word (the node status
 * standard): every node that can show a status (its manifest's `ui.status`,
 * `statusUiFor`) or that has a run or an outcome carries `status` — a
 * NodeStatus (idle · queued · running · done · failed · cancelled ·
 * interrupted, or "unknown" for a malformed outcome) resolved exactly as the
 * card's pill resolves it (`resolveNodeStatus`: the active run, else the
 * stored `lastRun`, else the orphan rule, else idle); `lastRun` is the
 * recorded outcome (with the failure text); a media card carries
 * `mediaReady` (`isMediaReady` — a handle, metadata read, not broken). A
 * generating card reads running, usable media is `mediaReady: true`, and a
 * finished run reads done — node data holds no status word to leak.
 */
import type { Edge, Node, Viewport } from "@xyflow/react";
import type { DerivedFrom } from "../types";
import type { CompactGraph } from "./schemas";
import { displayName } from "../canvas/displayName";
import { handleOf, isMediaReady } from "../kernel/media/pool";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { LastRunSchema, type LastRun } from "../kernel/protocol/status";
import type { RunView } from "../kernel/runs/runRegistry";
import { statusUiFor } from "../canvas/status/statusUi";
import { resolveNodeStatus } from "../canvas/status/useNodeStatus";
import { getNodeType } from "../kernel/registry/nodeTypes";

/** The live runs graph.get folds in (the app passes the run registry; omitted = no run is live). */
export interface GraphRuns {
  activeForNode(nodeId: string): RunView | undefined;
}

// FP1-2: `name` (the override), `trim`/`speed`/`mediaDurationSec` (video edits) joined the whitelists; FP1-3: `adjust` (the grade) on media nodes.
// The status standard (S4b): the raw `status` / `error` words left the whitelists — `status`, `lastRun` and `mediaReady` are derived per node.
const WHITELIST: Record<string, readonly string[]> = {
  asset: ["kind", "name", "durationSec", "mediaDurationSec", "trim", "speed", "adjust", "width", "height", "libraryItemId", "origin", "ephemeral", "frameClone", "liked"],
  // v6 (FP1-1): the generator types renamed — the whitelist keys are CANONICAL
  // ids (a pre-migration doc is rewritten at load, so old ids never reach here)
  "flow.imageGen": ["name", "prompt", "model", "aspect", "batch", "refsCollapsed", "lineId", "markId", "label"],
  "flow.videoGen": ["name", "prompt", "videoModel", "mode", "durationSec", "batch", "refsCollapsed", "lineId", "markId", "label"],
  genImage: ["genId", "batchId", "runId", "prompt", "model", "aspect", "name", "adjust", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "width", "height"],
  genVideo: ["genId", "batchId", "runId", "prompt", "videoModel", "durationSec", "mediaDurationSec", "trim", "speed", "adjust", "aspect", "mode", "name", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "posterKey", "width", "height"],
  text: ["name", "text"],
};

const GRAPH_NOTE = "Each node's data shows only the keys this view whitelists; omittedKeys names the data keys the node has that are not shown (names only, never values).";

const NO_RUNS: GraphRuns = { activeForNode: () => undefined };
const NO_KEYS: readonly string[] = [];

/** The data keys graph.get shows for a type: the core whitelist, else what the type's manifest declares (`agent.dataKeys` —
 *  a Captions card showed `{}` to agents until its plugin could say which keys matter, 2026-10-11), else nothing. */
export function agentDataKeys(type: string | undefined): readonly string[] {
  return WHITELIST[type ?? ""] ?? getNodeType(type)?.agent.dataKeys ?? NO_KEYS;
}

/** the derived status fields of one node (empty for a node that shows no status and never ran) */
function statusFields(n: Node, src: Record<string, unknown>, runs: GraphRuns): { status?: CompactGraph["nodes"][number]["status"]; lastRun?: LastRun; mediaReady?: boolean } {
  const like = { id: n.id, type: n.type, data: src };
  const out: { status?: CompactGraph["nodes"][number]["status"]; lastRun?: LastRun; mediaReady?: boolean } = {};
  if (mediaTypeOf(like) !== null) out.mediaReady = isMediaReady(like);
  const ui = statusUiFor(n.type);
  const run = runs.activeForNode(n.id);
  const hasMedia = handleOf(src as { blobKey?: string; path?: string; ephemeral?: boolean }) !== null; // the card's own rule (NodeShell) for the orphan read
  const view = resolveNodeStatus(n.id, run, src.lastRun, { hasMedia, ...(ui.orphan ? { orphan: ui.orphan } : {}) });
  const stored = src.lastRun !== undefined ? LastRunSchema.safeParse(src.lastRun) : undefined;
  const lastRun = stored?.success ? stored.data : undefined;
  if (ui.pill === "none" && view.status === "idle" && !lastRun) return out;
  out.status = view.status;
  if (lastRun) out.lastRun = lastRun;
  return out;
}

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
  meta: { canvasId: string | null; name: string; rev: number; viewport?: Viewport; derivedFrom?: DerivedFrom },
  runs: GraphRuns = NO_RUNS,
): CompactGraph {
  return {
    // a canvas drawn from a plan says so first, so an agent knows before it tries a structure command (DERIVED_CANVAS)
    ...(meta.derivedFrom ? { derivedFrom: { ...meta.derivedFrom } } : {}),
    canvasId: meta.canvasId,
    name: meta.name,
    rev: meta.rev,
    viewport: meta.viewport ? { x: meta.viewport.x, y: meta.viewport.y, zoom: meta.viewport.zoom } : { x: 0, y: 0, zoom: 1 },
    nodes: nodes.map((n) => {
      const byId = nodeIndex(nodes);
      const keep = agentDataKeys(n.type);
      const src = n.data as Record<string, unknown>;
      const data: Record<string, unknown> = {};
      for (const k of keep) if (src[k] !== undefined) data[k] = src[k];
      // FR-AGT-06: what the view leaves out is named, never silent (names only, never values; `lastRun` is shown as its own field)
      const shown = new Set(keep);
      const omittedKeys = Object.keys(src).filter((k) => !shown.has(k) && k !== "lastRun" && src[k] !== undefined);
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
        ...statusFields(n, src, runs),
        data,
        omittedKeys,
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
    note: GRAPH_NOTE,
  };
}
