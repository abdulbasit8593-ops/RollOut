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
 * - No provider armed = no model chip (never "(no provider)" on a card).
 * - A GENERATOR also shows what it has in flight — "2 running", "1 queued" —
 *   from its plugin fact `gen.runs` (genRuns.ts: the run registry's count;
 *   a generator itself shows no status pill, it stays re-runnable).
 *
 * Pure: it reads the node, the card's plugin facts and the registries,
 * nothing else. The core result manifests (src/canvas/nodeManifests.ts)
 * register it under MODEL_CHIP_ID; the generator factory names it too.
 */
import type { Chip } from "../../kernel/protocol/nodeUi";
import { getNodeType, type NodeLike } from "../../kernel/registry/nodeTypes";
import { modelById, videoModelById } from "./catalog";
import { GEN_RUNS_FACTS, runCountLabel, type GenRunCount } from "./genRuns";

export const MODEL_CHIP_ID = "gen.modelChip";

const NONE: readonly Chip[] = Object.freeze([]);

export function modelChips(node: NodeLike, ext?: Readonly<Record<string, unknown>>): readonly Chip[] {
  const m = getNodeType(node.type);
  if (!m) return NONE;
  const d = (node.data ?? {}) as Record<string, unknown>;
  if (m.category === "results" && typeof d.blobKey === "string" && d.blobKey) return NONE;
  const out: Chip[] = [];
  const video = m.ports.find((p) => p.direction === "out")?.dataType === "video";
  const raw = video ? d.videoModel : d.model;
  const view = video ? videoModelById(typeof raw === "string" ? raw : undefined) : modelById(typeof raw === "string" ? raw : undefined);
  const generator = m.category === "generators";
  // a generator: "2 running" first, then the model as the corner chip (the provider's letter tile + the name, tone model)
  const busy = runCountLabel(ext?.[GEN_RUNS_FACTS] as GenRunCount | undefined);
  if (busy && generator) out.push({ id: "runs", label: busy, tone: "accent" });
  if (view.id) out.push(generator ? { id: "model", label: view.name, tone: "model", tile: view.iconLetter, title: "The model this card runs — click it to change" } : { id: "model", label: view.name, tone: "muted" });
  if (busy && !generator) out.push({ id: "runs", label: busy, tone: "accent" });
  return out.length ? out : NONE;
}
