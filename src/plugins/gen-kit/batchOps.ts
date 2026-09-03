/**
 * Batch operations for multi-selected generator nodes — the pure planning
 * side (unit-tested). The context menu applies these plans via the store.
 */
import type { Edge, Node } from "@xyflow/react";
import type { Batch, GenNodeData, VideoModelId } from "../../types";
import { clampDuration, DEFAULT_VIDEO_MODEL } from "../../gen/models";

export interface BatchPlan {
  apply: string[];
  skipped: number;
}

/** Every selected generator can take a quantity. */
export function planQuantity(nodes: Node[]): string[] {
  return nodes.filter((n) => n.type === "flow.imageGen" || n.type === "flow.videoGen").map((n) => n.id);
}

/** Duration applies to video generators whose model legally supports it. */
export function planDuration(nodes: Node[], sec: number): BatchPlan {
  const videos = nodes.filter((n) => n.type === "flow.videoGen");
  const apply: string[] = [];
  let skipped = 0;
  for (const n of videos) {
    const model = ((n.data as GenNodeData).videoModel ?? DEFAULT_VIDEO_MODEL) as VideoModelId;
    if (clampDuration(model, sec) === sec) apply.push(n.id);
    else skipped++;
  }
  return { apply, skipped };
}

/** Model changes apply per kind; video model switches snap the duration. */
export function planModel(nodes: Node[], kind: "flow.imageGen" | "flow.videoGen"): string[] {
  return nodes.filter((n) => n.type === kind).map((n) => n.id);
}

export function quantityLabel(q: Batch): string {
  return `×${q}`;
}

/** Text carried into a node by incoming note edges, source order preserved. */
export function collectNoteTexts(nodes: Node[], edges: Edge[], targetId: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return edges
    .filter((e) => e.target === targetId && (e.data as { kind?: string } | undefined)?.kind === "note")
    .map((e) => byId.get(e.source))
    .filter((n): n is Node => !!n && n.type === "text")
    .map((n) => String((n.data as { text?: string }).text ?? "").trim())
    .filter(Boolean);
}

/** Prompt-append for batch ops: a clean single-space join, empty-safe. */
export function appendedPrompt(oldPrompt: string, addition: string): string {
  const add = addition.trim();
  if (!add) return oldPrompt;
  const base = oldPrompt.trim();
  return base ? `${base} ${add}` : add;
}
