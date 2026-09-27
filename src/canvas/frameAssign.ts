/**
 * Frame assignment helpers (moved verbatim out of the retired LeftPanel.tsx
 * in Phase 0). Each selected video generator gets its own duplicate of the
 * chosen image, wired as the first/last frame slot — or as an ingredient —
 * so one popular frame never fans a dozen edges across the canvas.
 * Re-assigning a slot removes the previous dock-made duplicate and its edge:
 * WHICH edge leaves is the registry's capacity rule (`capacityConflicts`,
 * Phase 6 H8); the clone-delete cascade stays here, because only this file
 * knows it made the clone.
 */
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import type { Edge, Node } from "@xyflow/react";
import { refEdge } from "./edgeRules";
import { capacityConflicts, getNodeType } from "../kernel/registry/nodeTypes";
import { createNode, declaresGeometry } from "./createNode";
import { newId } from "../utils/ids";
import { log } from "../plugins/terminal/store";

/** Drop the slot's previous edge — and, when its source was a dock-made duplicate, that clone and every edge touching it. */
function evictSlot(next: Edge, gen: Node, nodes: Node[], edges: Edge[]): { nodes: Node[]; edges: Edge[] } {
  for (const prev of capacityConflicts(next, edges, gen.type).evict) {
    edges = edges.filter((e) => e.id !== prev.id);
    const prevSrc = nodes.find((n) => n.id === prev.source);
    if ((prevSrc?.data as { frameClone?: boolean } | undefined)?.frameClone) {
      nodes = nodes.filter((n) => n.id !== prev.source);
      edges = edges.filter((e) => e.source !== prev.source && e.target !== prev.source);
    }
  }
  return { nodes, edges };
}

export function assignFrame(sourceId: string, slot: "first" | "last") {
  const store = canvasStore.getState();
  const source = store.nodes.find((n) => n.id === sourceId);
  if (!source) return;
  const gens = store.nodes.filter((n) => n.type === "flow.videoGen" && n.selected);
  if (gens.length === 0) {
    useApp.getState().toast("Select one or more video generators first");
    return;
  }
  store.snapshot();
  store.mutate(
    (d) => {
      let nodes = [...d.nodes];
      let edges = [...d.edges];
      for (const gen of gens) {
        // a per-generator duplicate, wired into the slot; its box is its manifest's (createNode — F2a)
        const born = createNode(
          source.type ?? "asset",
          { x: gen.position.x - 216, y: gen.position.y + (slot === "first" ? -4 : 156) },
          { ...source.data, selected: false, stacked: false, dimmed: false, genId: undefined, frameClone: true },
          { id: newId(source.type === "genImage" ? "genimg" : "asset") },
        );
        // a type that does not declare its box yet (the result cards until their family step) keeps its source's size
        const clone: Node = declaresGeometry(getNodeType(born.type))
          ? born
          : { ...born, width: typeof source.width === "number" ? source.width : 176, height: typeof source.height === "number" ? source.height : 313 };
        const next = refEdge(clone.id, gen.id, slot);
        // out with the old assignment (and its dock-made duplicate), then in with the new
        ({ nodes, edges } = evictSlot(next, gen, nodes, edges));
        nodes.push(clone);
        edges.push(next);
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  log("frames", `${slot === "first" ? "start" : "end"} frame → ${gens.length} video gen(s), one duplicate each`);
}

export interface FrameSpec {
  name: string;
  path?: string;
  blobKey?: string;
  posterKey?: string;
  width?: number;
  height?: number;
}

/** Assign an image that may not be on the canvas yet: each selected video
 *  generator gets its own fresh asset clone, wired as the requested slot —
 *  or as a plain ingredient reference. */
export function assignFrameFromSpec(spec: FrameSpec, slot: "first" | "last" | "ingredient") {
  const store = canvasStore.getState();
  const gens = store.nodes.filter((n) => n.type === "flow.videoGen" && n.selected);
  if (gens.length === 0) {
    useApp.getState().toast("Select one or more video generators first");
    return;
  }
  store.snapshot();
  store.mutate(
    (d) => {
      let nodes = [...d.nodes];
      let edges = [...d.edges];
      for (const gen of gens) {
        // an image card whose box is the manifest's (createNode — F2a)
        const clone = createNode(
          "asset",
          { x: gen.position.x - 216, y: gen.position.y + (slot === "first" ? -4 : slot === "last" ? 156 : 316) },
          {
            kind: "image",
            status: "ready",
            name: spec.name,
            path: spec.path ?? "",
            blobKey: spec.blobKey,
            posterKey: spec.posterKey,
            width: spec.width,
            height: spec.height,
            frameClone: true,
          },
        );
        const next = slot === "ingredient" ? refEdge(clone.id, gen.id) : refEdge(clone.id, gen.id, slot);
        // a frame slot holds one edge: the previous occupant (and its clone) leaves; an ingredient just joins
        if (slot !== "ingredient") ({ nodes, edges } = evictSlot(next, gen, nodes, edges));
        nodes.push(clone);
        edges.push(next);
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  log("frames", `${slot === "ingredient" ? "ingredient" : slot === "first" ? "start frame" : "end frame"} → ${gens.length} gen(s)`);
}
