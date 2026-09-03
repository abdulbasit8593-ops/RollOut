/**
 * Spawn generators FROM selected image nodes. Frames mode: one video gen
 * PER image (that image wired as first/last frame). Ingredients: either one
 * gen fed by ALL images, or one gen per image.
 *
 * Phase 2: writes exactly the data addGenNode writes (defaultGenData) and
 * real edgeRules edges — the old local refEdge stored HANDLE ids in
 * data.slot, which slotEdgeOf/refNodesOf never matched (07 §5.5).
 */
import type { Node } from "@xyflow/react";
import { canvasStore, defaultGenData } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import { refEdge } from "./edgeRules";

const wOf = (n: Node) => (n.measured?.width as number | undefined) ?? (typeof n.width === "number" ? n.width : 200);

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
        const genId = newId("videoGen");
        nodes.push({
          id: genId,
          type: "flow.videoGen",
          position: { x: img.position.x + wOf(img) + 70, y: img.position.y },
          data: defaultGenData("flow.videoGen"),
          width: 380,
        });
        edges.push(refEdge(img.id, genId, slot));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast(`${imgs.length} video generator(s) created (${slot} frame)`);
}

export function spawnIngredientGens(imageIds: string[], kind: "flow.videoGen" | "flow.imageGen", per: "one" | "each"): void {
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
        const genId = newId(kind.split(".").pop()!);
        // an ingredient spawn is born in ingredients mode (decision D2): its edges target the "ref" handle
        const data = kind === "flow.videoGen" ? { ...defaultGenData("flow.videoGen"), mode: "ingredients" as const } : defaultGenData("flow.imageGen");
        nodes.push({ id: genId, type: kind, position: { x: right + 70, y: top }, data, width: 380 });
        for (const g of group) edges.push(refEdge(g.id, genId));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast("Generator(s) created with ingredients");
}
