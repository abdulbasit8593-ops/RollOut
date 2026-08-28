/**
 * Canvas copy/paste. Ctrl+C captures BOTH readings of the selection:
 * exactly the selected nodes, and the whole workflow(s) they belong to
 * (every node reachable through edges). Ctrl+V pastes at the mouse — and
 * when the two readings differ, a small menu at the paste point asks which
 * one you meant. Ids are remapped, internal edges follow, gen/batch links
 * are remapped when their owner came along and dropped when it didn't.
 */
import type { Edge, Node } from "@xyflow/react";
import { canvasStore } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import { log } from "../terminal/terminalStore";
import { getRf } from "./rfInstance";
import { dispatch } from "../kernel/commands/bus";

interface Clip {
  selection: { nodes: Node[]; edges: Edge[] };
  workflow: { nodes: Node[]; edges: Edge[] };
}

let clip: Clip | null = null;

/** Every node connected (any direction, any distance) to the seed set. */
export function workflowClosure(_nodes: Node[], edges: Edge[], seedIds: string[]): Set<string> {
  const out = new Set(seedIds);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of edges) {
      if (out.has(e.source) && !out.has(e.target)) {
        out.add(e.target);
        grew = true;
      }
      if (out.has(e.target) && !out.has(e.source)) {
        out.add(e.source);
        grew = true;
      }
    }
  }
  return out;
}

function subgraph(nodes: Node[], edges: Edge[], ids: Set<string>): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: structuredClone(nodes.filter((n) => ids.has(n.id))),
    edges: structuredClone(edges.filter((e) => ids.has(e.source) && ids.has(e.target))),
  };
}

export function copySelection(): void {
  const { nodes, edges } = canvasStore.getState();
  const selIds = nodes.filter((n) => n.selected).map((n) => n.id);
  if (selIds.length === 0) return;
  const closure = workflowClosure(nodes, edges, selIds);
  clip = {
    selection: subgraph(nodes, edges, new Set(selIds)),
    workflow: subgraph(nodes, edges, closure),
  };
  log("clipboard", `copied ${selIds.length} node(s) · workflow of ${closure.size}`);
}

/** Paste one of the captured readings with fresh ids at the given point. */
export function pasteGraph(which: "selection" | "workflow", at: { x: number; y: number }): void {
  if (!clip) return;
  const src = clip[which];
  if (src.nodes.length === 0) return;
  const idMap = new Map(src.nodes.map((n) => [n.id, newId(n.type ?? "node")]));

  const minX = Math.min(...src.nodes.map((n) => n.position.x));
  const minY = Math.min(...src.nodes.map((n) => n.position.y));
  const dx = at.x - minX;
  const dy = at.y - minY;

  const nodes: Node[] = src.nodes.map((n) => {
    const data = { ...(n.data as Record<string, unknown>) };
    // links to owners that came along get remapped; orphaned links drop
    for (const key of ["genId", "batchId"]) {
      const v = data[key];
      if (typeof v === "string") {
        if (idMap.has(v)) data[key] = idMap.get(v);
        else delete data[key];
      }
    }
    return {
      ...n,
      id: idMap.get(n.id)!,
      position: { x: n.position.x + dx, y: n.position.y + dy },
      selected: true,
      data,
    };
  });
  const edges: Edge[] = src.edges.map((e) => ({
    ...e,
    id: newId("edge"),
    source: idMap.get(e.source)!,
    target: idMap.get(e.target)!,
  }));

  const store = canvasStore.getState();
  store.snapshot();
  store.mutate(
    (d) => ({
      nodes: [...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), ...nodes],
      edges: [...d.edges, ...edges],
    }),
    { snapshot: false },
  );
  log("clipboard", `pasted ${nodes.length} node(s) (${which})`);
}

/** Ctrl+V entry: pastes directly when both readings agree, else asks. */
export function pasteAt(screen: { x: number; y: number }): void {
  if (!clip) return;
  const at = getRf()?.screenToFlowPosition(screen) ?? { x: 0, y: 0 };
  const selN = clip.selection.nodes.length;
  const wfN = clip.workflow.nodes.length;
  if (wfN <= selN) return void dispatch("canvas.pasteGraph", { which: "selection", at }, { source: "keyboard" });
  useApp.getState().openCtxMenu({
    x: screen.x,
    y: screen.y,
    items: [
      { label: `Paste selection (${selN})`, run: () => void dispatch("canvas.pasteGraph", { which: "selection", at }, { source: "keyboard" }) },
      { label: `Paste whole workflow (${wfN})`, run: () => void dispatch("canvas.pasteGraph", { which: "workflow", at }, { source: "keyboard" }) },
    ],
  });
}

export function hasClipboard(): boolean {
  return clip !== null;
}
