/**
 * The connection rulebook: which handle-to-handle links are legal, and how a
 * user-drawn connection becomes a typed edge. Both React Flow (validation)
 * and the store (edge creation) read from here, so the rules live once.
 *
 * Legal connections:
 *   image sources → imageGen "ref"                      reference image
 *   image sources → videoGen "ref" / "frameFirst" / "frameLast"
 *   VIDEO sources → videoGen "ref"  ONLY when the target runs
 *                   Omni Flash in Ingredients mode
 * (image sources = uploaded image assets, generated images;
 *  video sources = uploaded video assets, generated videos)
 */
import type { Connection, Edge, Node } from "@xyflow/react";
import type { AssetNodeData, FlowEdgeData, GenNodeData } from "../types";
import { newId } from "../utils/ids";
import { DEFAULT_VIDEO_MODE, DEFAULT_VIDEO_MODEL, videoRefsAllowed } from "../gen/models";

function isImageSource(node: Node | undefined): boolean {
  if (!node) return false;
  if (node.type === "genImage") return true;
  if (node.type === "asset") return (node.data as AssetNodeData).kind === "image";
  return false;
}

function isVideoSource(node: Node | undefined): boolean {
  if (!node) return false;
  if (node.type === "genVideo") return true;
  if (node.type === "asset") return (node.data as AssetNodeData).kind === "video";
  return false;
}

export function isValidConnection(conn: Edge | Connection, nodes: Node[]): boolean {
  if (!conn.source || !conn.target || conn.source === conn.target) return false;
  const source = nodes.find((n) => n.id === conn.source);
  const target = nodes.find((n) => n.id === conn.target);
  if (!source || !target) return false;

  // a text note may attach to ANY node (via its "note" anchor)
  if (source.type === "text") return target.type !== "text";

  if (target.type === "imageGen") {
    return conn.targetHandle === "ref" && isImageSource(source);
  }

  if (target.type === "videoGen") {
    const handle = conn.targetHandle ?? "ref";
    if (handle === "frameFirst" || handle === "frameLast") return isImageSource(source);
    if (handle !== "ref") return false;
    if (isImageSource(source)) return true;
    if (isVideoSource(source)) {
      const d = target.data as GenNodeData;
      return videoRefsAllowed(d.videoModel ?? DEFAULT_VIDEO_MODEL, d.mode ?? DEFAULT_VIDEO_MODE);
    }
  }
  return false;
}

/** Build the enriched edge for a user-drawn connection (null = illegal). */
export function buildEdgeForConnection(conn: Connection, nodes: Node[]): Edge | null {
  const src = nodes.find((n) => n.id === conn.source);
  if (src?.type === "text") {
    return {
      id: newId("edge"),
      source: conn.source!,
      target: conn.target!,
      sourceHandle: conn.sourceHandle ?? undefined,
      targetHandle: "note", // notes always dock at the top anchor
      type: "flow",
      data: { kind: "note" } satisfies FlowEdgeData,
    };
  }
  if (!isValidConnection(conn, nodes)) return null;
  const handle = conn.targetHandle ?? undefined;
  const slot: FlowEdgeData["slot"] =
    handle === "frameFirst" ? "first" : handle === "frameLast" ? "last" : undefined;
  const data: FlowEdgeData = { kind: "ref", slot, deletable: true, tone: "normal" };
  return {
    id: newId("edge"),
    type: "flow",
    source: conn.source,
    target: conn.target,
    sourceHandle: conn.sourceHandle ?? undefined,
    targetHandle: handle,
    data,
  };
}

/** Auto edge from a generator to one of its results (never deletable). */
export function resultEdge(genId: string, resultNodeId: string): Edge {
  const data: FlowEdgeData = { kind: "result", deletable: false, tone: "normal" };
  return {
    id: newId("edge"),
    type: "flow",
    source: genId,
    sourceHandle: "out",
    target: resultNodeId,
    targetHandle: "in",
    data,
  };
}

/** System-made ref edge (upload buttons / "+ → generate"), still detachable. */
export function refEdge(sourceId: string, genId: string, slot?: FlowEdgeData["slot"]): Edge {
  const data: FlowEdgeData = { kind: "ref", slot, deletable: true, tone: "normal" };
  const targetHandle = slot === "first" ? "frameFirst" : slot === "last" ? "frameLast" : "ref";
  return {
    id: newId("edge"),
    type: "flow",
    source: sourceId,
    sourceHandle: "out",
    target: genId,
    targetHandle,
    data,
  };
}
