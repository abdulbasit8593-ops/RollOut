/**
 * The kit-side model/aspect catalog surface (FP1-1, task 7 — the I15 sweep).
 * What used to be `src/gen/models.ts` split in two: the provider-agnostic
 * tables live HERE, and every model-specific question (labels, credits,
 * durations, reference rules) is answered from the ACTIVE provider's
 * models.json — core never spells a model id again.
 */
import type { Aspect, Batch, VideoMode } from "../../types";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import type { ModelEntry } from "./provider";
import { listGenerationProviders } from "./registry";
import { generatorTypeId } from "./nodeTypes";

/* ------------------------- agnostic layout tables ------------------------- */

export const ASPECTS: Aspect[] = ["16:9", "4:3", "1:1", "3:4", "9:16"];

/** Card size (canvas px) of a generated-image node per aspect. */
export const ASPECT_CARD: Record<Aspect, { w: number; h: number }> = {
  "16:9": { w: 276, h: 155 },
  "4:3": { w: 248, h: 186 },
  "1:1": { w: 220, h: 220 },
  "3:4": { w: 186, h: 248 },
  "9:16": { w: 176, h: 313 },
};

/** Pixel size of the (placeholder) render per aspect. */
export const ASPECT_RENDER: Record<Aspect, { w: number; h: number }> = {
  "16:9": { w: 768, h: 432 },
  "4:3": { w: 640, h: 480 },
  "1:1": { w: 640, h: 640 },
  "3:4": { w: 480, h: 640 },
  "9:16": { w: 432, h: 768 },
};

export const DEFAULT_ASPECT: Aspect = "9:16";
export const DEFAULT_BATCH: Batch = 1;
export const DEFAULT_VIDEO_MODE: VideoMode = "frames";
export const DEFAULT_DURATION = 8;

export function cycleBatch(b: Batch): Batch {
  return (b >= 4 ? 1 : b + 1) as Batch;
}

/** Card size for generated-video previews (vertical, like the ad format). */
export const VIDEO_CARD = ASPECT_CARD["9:16"];
export const VIDEO_RENDER = ASPECT_RENDER["9:16"];

/* --------------------- catalog-driven model questions --------------------- */

const provider = () => listGenerationProviders()[0];

/** Every model of a kind the ACTIVE provider offers ([] with no provider). */
export function modelsOf(kind: "image" | "video"): ModelEntry[] {
  return provider()?.models.filter((m) => m.kind === kind) ?? [];
}

export const MODEL_FILTER_CHIPS = ["Realistic", "Upscaling", "Editing", "Fast", "Low Cost"];

/** The generator manifests' defaults ARE the default-model authority (the
 *  provider declared them to the factory — validated there, terminally).
 *  Kit-neutral: the type ids come from the factory's registration, never a
 *  hardcoded provider namespace; "" when no provider is armed (never a throw
 *  — this renders in chips and menus, review S11). */
export function defaultImageModelId(): string {
  const t = generatorTypeId("image");
  return t ? String(getNodeType(t)?.defaults.model ?? "") : "";
}
export function defaultVideoModelId(): string {
  const t = generatorTypeId("video");
  return t ? String(getNodeType(t)?.defaults.videoModel ?? "") : "";
}

const TIER_RANK = { cheap: 0, standard: 1, premium: 2 } as const;

/** The catalog entry for a model id; an unknown/missing id answers the KIND'S
 *  default entry (the P6.3b rule, now catalog-driven), and the last resort is
 *  the CHEAPEST tier — never whatever happens to sit first in models.json
 *  (a silent premium default is a money bug, review S10). */
export function modelEntry(kind: "image" | "video", id: string | undefined): ModelEntry | undefined {
  const list = modelsOf(kind);
  const cheapest = [...list].sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier])[0];
  return list.find((m) => m.id === id) ?? list.find((m) => m.id === (kind === "image" ? defaultImageModelId() : defaultVideoModelId())) ?? cheapest;
}

/** The legal clip lengths for a video model (a model without durations gets the default). */
export function durationsOf(videoModelId: string | undefined): number[] {
  return modelEntry("video", videoModelId)?.capabilities.durations ?? [DEFAULT_DURATION];
}

/** Clamp a duration to what the model supports (used when switching models). */
export function clampDuration(videoModelId: string | undefined, durationSec: number): number {
  const list = durationsOf(videoModelId);
  return list.includes(durationSec) ? durationSec : list[list.length - 1];
}

/** Can this generator accept VIDEO files as references right now? (catalog + mode) */
export function videoRefsAllowed(videoModelId: string | undefined, mode: VideoMode): boolean {
  return (modelEntry("video", videoModelId)?.capabilities.refs.video ?? false) && mode === "ingredients";
}

/* ------------------------- the picker/chip view --------------------------- */

/** What the picker and the settings pills render — the old ModelInfo shape,
 *  now a VIEW over a catalog entry (ui extras are presentation, never wire). */
export interface ModelView {
  id: string;
  name: string;
  iconLetter: string;
  credits: number;
  badge?: string;
  tags: string[];
  description: string;
  durations?: number[];
}

function view(e: ModelEntry | undefined): ModelView {
  if (!e) return { id: "", name: "(no provider)", iconLetter: "?", credits: 0, tags: [], description: "No generation provider is enabled — check Settings → Plugins." };
  return {
    id: e.id,
    name: e.label,
    iconLetter: e.ui?.iconLetter ?? e.label.slice(0, 1).toUpperCase(),
    credits: e.ui?.credits ?? 0,
    badge: e.ui?.badge,
    tags: e.ui?.tags ?? [],
    description: e.ui?.description ?? "",
    ...(e.capabilities.durations ? { durations: [...e.capabilities.durations] } : {}),
  };
}

/** The first video model whose catalog allows VIDEO references — what a
 *  video-ingredient spawn selects (data-driven; was a hardcoded model id). */
export function videoRefCapableModelId(): string {
  return modelsOf("video").find((m) => m.capabilities.refs.video)?.id ?? defaultVideoModelId();
}

export const imageModelViews = (): ModelView[] => modelsOf("image").map(view);
export const videoModelViews = (): ModelView[] => modelsOf("video").map(view);
/** The view for an id — unknown/missing ids answer the kind's default (P6.3b, catalog-driven). */
export const modelById = (id: string | undefined): ModelView => view(modelEntry("image", id));
export const videoModelById = (id: string | undefined): ModelView => view(modelEntry("video", id));
