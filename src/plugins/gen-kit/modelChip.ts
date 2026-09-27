/**
 * The model chip (the node standard, a chips FUNCTION — `ui.header.chipsFn`):
 * the label of the model a card was made with, or will run, answered from the
 * ACTIVE provider's catalog (I15: never a model id or label spelled in core).
 *
 * - Which model field is read follows the manifest's OUT port: a card that
 *   puts out video names `data.videoModel`, anything else `data.model`.
 * - A generated result (category `results`) shows it only while it has no
 *   bytes yet — queued, generating, failed, cancelled, interrupted — so a
 *   finished take is its picture and its name, as before; the model it came
 *   from is in the Inspector.
 * - No provider armed = no chip (never "(no provider)" on a card).
 *
 * Pure: it reads the node and the registries, nothing else. The core result
 * manifests (src/canvas/nodeManifests.ts) register it under MODEL_CHIP_ID.
 */
import type { Chip } from "../../kernel/protocol/nodeUi";
import { getNodeType, type NodeLike } from "../../kernel/registry/nodeTypes";
import { modelById, videoModelById } from "./catalog";

export const MODEL_CHIP_ID = "gen.modelChip";

const NONE: readonly Chip[] = Object.freeze([]);

export function modelChips(node: NodeLike): readonly Chip[] {
  const m = getNodeType(node.type);
  if (!m) return NONE;
  const d = (node.data ?? {}) as Record<string, unknown>;
  if (m.category === "results" && typeof d.blobKey === "string" && d.blobKey) return NONE;
  const video = m.ports.find((p) => p.direction === "out")?.dataType === "video";
  const raw = video ? d.videoModel : d.model;
  const view = video ? videoModelById(typeof raw === "string" ? raw : undefined) : modelById(typeof raw === "string" ? raw : undefined);
  if (!view.id) return NONE;
  return [{ id: "model", label: view.name, tone: "muted" }];
}
