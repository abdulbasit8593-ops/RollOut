/**
 * Spawn generators FROM selected image nodes. Frames mode: one video gen
 * PER image (that image wired as first/last frame). Ingredients: either one
 * gen fed by ALL images, or one gen per image.
 */
import type { Node, Edge } from "@xyflow/react";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import type { FrameSpec } from "../panels/LeftPanel";

function specOf(n: Node): FrameSpec {
  const d = n.data as { name?: string; path?: string; blobKey?: string; posterKey?: string; width?: number; height?: number };
  return { name: d.name ?? "image", path: d.path, blobKey: d.blobKey, posterKey: d.posterKey, width: d.width, height: d.height };
}
const wOf = (n: Node) => (n.measured?.width as number | undefined) ?? (typeof n.width === "number" ? n.width : 200);

function refEdge(img: string, gen: string, slot: "frameFirst" | "frameLast" | "ref"): Edge {
  return { id: newId("e"), source: img, target: gen, targetHandle: slot, type: "flow", data: { kind: "ref", slot } } as Edge;
}

export function spawnFrameGens(imageIds: string[], slot: "first" | "last"): void {
  const store = canvasStore.getState();
  const imgs = store.nodes.filter((n) => imageIds.includes(n.id));
  if (imgs.length === 0) return;
  store.snapshot();
  store.mutate(
    (d) => {
      const nodes = [...d.nodes];
      const edges = [...d.edges];
      for (const img of imgs) {
        const genId = newId("gen");
        nodes.push({
          id: genId,
          type: "videoGen",
          position: { x: img.position.x + wOf(img) + 70, y: img.position.y },
          data: { prompt: "", model: "veo-3.1", batch: 1, durationSec: 8, aspect: "9:16", [slot === "first" ? "frameFirst" : "frameLast"]: specOf(img) },
        } as never);
        edges.push(refEdge(img.id, genId, slot === "first" ? "frameFirst" : "frameLast"));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast(`${imgs.length} video generator(s) created (${slot} frame)`);
}

export function spawnIngredientGens(imageIds: string[], kind: "videoGen" | "imageGen", per: "one" | "each"): void {
  const store = canvasStore.getState();
  const imgs = store.nodes.filter((n) => imageIds.includes(n.id));
  if (imgs.length === 0) return;
  store.snapshot();
  store.mutate(
    (d) => {
      const nodes = [...d.nodes];
      const edges = [...d.edges];
      const groups = per === "one" ? [imgs] : imgs.map((i) => [i]);
      for (const group of groups) {
        const right = Math.max(...group.map((g) => g.position.x + wOf(g)));
        const top = Math.min(...group.map((g) => g.position.y));
        const genId = newId("gen");
        nodes.push({
          id: genId,
          type: kind,
          position: { x: right + 70, y: top },
          data: { prompt: "", model: kind === "videoGen" ? "veo-3.1" : "nano-banana", batch: 1, ...(kind === "videoGen" ? { durationSec: 8, aspect: "9:16" } : {}), ingredients: group.map(specOf) },
        } as never);
        for (const g of group) edges.push(refEdge(g.id, genId, "ref"));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast("Generator(s) created with ingredients");
}
