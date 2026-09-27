/**
 * What a generator card shows about its settings — ONE reading shared by its
 * still body (GeneratorStill: static labels) and its live body
 * (GeneratorLive: the pill's buttons), so the two tiers never disagree. Pure:
 * it reads the node's data, the graph facts the shell hands in, the manifest
 * and the ACTIVE provider's catalog (I15: labels come from models.json, never
 * spelled here).
 *
 * - The KIND follows the manifest's out port: a generator that puts out video
 *   is the video kind (model = `videoModel`, plus duration and mode).
 * - The references line: the image kind counts every reference; the video
 *   kind counts its ingredients in Ingredients mode and shows its two frame
 *   slots (filled or empty) in Frames mode.
 */
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import type { NodeFacts } from "../../state/canvasIndex";
import type { Aspect, Batch, VideoMode } from "../../types";
import { DEFAULT_ASPECT, DEFAULT_BATCH, DEFAULT_DURATION, DEFAULT_VIDEO_MODE, modelById, videoModelById } from "../../plugins/gen-kit/catalog";

export type GeneratorKind = "image" | "video";

/** image or video, from the manifest's out port (a placeholder reads as image) */
export function generatorKind(m: NodeTypeManifest | undefined): GeneratorKind {
  return m?.ports.find((p) => p.direction === "out")?.dataType === "video" ? "video" : "image";
}

export interface GeneratorSettings {
  kind: GeneratorKind;
  prompt: string;
  batch: Batch;
  /** the catalog's view of the chosen model (id, label) */
  modelId: string;
  modelName: string;
  aspect: Aspect;
  /** video only */
  durationSec?: number;
  mode?: VideoMode;
}

export function generatorSettings(kind: GeneratorKind, data: Readonly<Record<string, unknown>>): GeneratorSettings {
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const base = {
    kind,
    prompt: str(data.prompt) ?? "",
    batch: (typeof data.batch === "number" ? data.batch : DEFAULT_BATCH) as Batch,
    aspect: (str(data.aspect) ?? DEFAULT_ASPECT) as Aspect,
  };
  if (kind === "image") {
    const m = modelById(str(data.model));
    return { ...base, modelId: m.id, modelName: m.name };
  }
  const m = videoModelById(str(data.videoModel));
  return {
    ...base,
    modelId: m.id,
    modelName: m.name,
    durationSec: typeof data.durationSec === "number" ? data.durationSec : DEFAULT_DURATION,
    mode: (str(data.mode) ?? DEFAULT_VIDEO_MODE) as VideoMode,
  };
}

/** "3 refs", "1 ref", "1✓ 2· frames", or null when there is nothing to say (pure). */
export function referencesLabel(s: Pick<GeneratorSettings, "kind" | "mode">, refs: NodeFacts["refs"]): string | null {
  if (s.kind === "video" && s.mode === "frames") return `${refs.firstFilled ? "1✓" : "1·"} ${refs.lastFilled ? "2✓" : "2·"} frames`;
  const n = s.kind === "video" ? refs.ingredientCount : refs.names.length;
  if (n <= 0) return null;
  return n === 1 ? "1 ref" : `${n} refs`;
}

/** the prompt box's placeholder */
export const promptPlaceholder = (kind: GeneratorKind): string => (kind === "video" ? "Describe the video..." : "Describe the image...");

/** The settings as ONE static line (the still card's pill row): "2 refs · 1x · Model · 9:16 · 8s · Frames". */
export function settingsLine(s: GeneratorSettings, refs: NodeFacts["refs"]): string {
  const parts = [referencesLabel(s, refs), `${s.batch}x`, s.modelName || null, s.aspect];
  if (s.kind === "video") parts.push(`${s.durationSec}s`, s.mode === "frames" ? "Frames" : "Ingredients");
  return parts.filter((p): p is string => !!p).join(" · ");
}
