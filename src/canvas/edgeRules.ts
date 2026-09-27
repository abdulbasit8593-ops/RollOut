/**
 * The connection rulebook: which handle-to-handle links are legal, and how a
 * user-drawn connection becomes a typed edge. Both React Flow (validation)
 * and the store (edge creation) read from here, so the rules live once.
 *
 * Phase 6: the rules are no longer written here — they are DATA. The six
 * node-type manifests (`nodeManifests.ts`) declare every port with its data
 * type, capacity and predicate, and the kernel registry's `connectionVerdict`
 * decides. The exported signatures are unchanged; the characterization
 * snapshot (`tests/edgeRules.characterization.test.ts`) pins every cell.
 *
 * Legal connections (as the manifests say):
 *   image sources → imageGen "ref"                      reference image
 *   image sources → videoGen "ref" / "frameFirst" / "frameLast"
 *   VIDEO sources → videoGen "ref"  ONLY when the target's model + mode accept
 *                   video ingredients (the provider's namespaced
 *                   `<ns>.videoRefsAllowed` predicate reads its catalog)
 *   a text note   → any node with a note anchor (never another note, itself, or nothing)
 * (image sources = uploaded image assets, generated images;
 *  video sources = uploaded video assets, generated videos)
 * Mode-gating (which ports are connectable right now) is a UI affordance of the
 * video generator's manifest (`ui.ports.*.activeWhen` ghosts), not a rule here —
 * programmatic wiring stays mode-agnostic.
 */
import type { Connection, Edge, Node } from "@xyflow/react";
import type { FlowEdgeData } from "../types";
import { newId } from "../utils/ids";
import "./nodeManifests"; // the six core manifests register at module evaluation
import { connectionVerdict, type NodeLike, type Verdict } from "../kernel/registry/nodeTypes";

const like = (n: Node | undefined): NodeLike | undefined => (n ? { id: n.id, type: n.type, data: n.data as Record<string, unknown> } : undefined);

/** The registry's verdict for a connection over the given nodes — `reason` says why when it is not valid. */
export function verdictFor(conn: Edge | Connection, nodes: Node[]): Verdict {
  const source = conn.source ? nodes.find((n) => n.id === conn.source) : undefined;
  const target = conn.target ? nodes.find((n) => n.id === conn.target) : undefined;
  return connectionVerdict(like(source), like(target), conn.targetHandle, conn.sourceHandle);
}

export function isValidConnection(conn: Edge | Connection, nodes: Node[]): boolean {
  return verdictFor(conn, nodes).valid;
}

/** Build the enriched edge for a user-drawn connection (null = illegal). */
export function buildEdgeForConnection(conn: Connection, nodes: Node[]): Edge | null {
  const v = verdictFor(conn, nodes);
  if (!v.valid || !v.kind) return null;
  if (v.kind === "note") {
    return {
      id: newId("edge"),
      source: conn.source,
      target: conn.target,
      sourceHandle: conn.sourceHandle ?? undefined,
      targetHandle: v.targetHandle, // notes always dock at the top anchor
      type: "flow",
      data: { kind: "note" } satisfies FlowEdgeData,
    };
  }
  const data: FlowEdgeData = { kind: "ref", slot: v.slot as FlowEdgeData["slot"], deletable: true, tone: "normal" };
  return {
    id: newId("edge"),
    type: "flow",
    source: conn.source,
    target: conn.target,
    sourceHandle: conn.sourceHandle ?? undefined,
    targetHandle: v.targetHandle,
    data,
  };
}

/** Result edge: generator "out" → result card "in" (kernel-made; not deletable). */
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

/** System-made reference edge (uploads, spawned generators, frame assignment): "out" → ref / frameFirst / frameLast. */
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
