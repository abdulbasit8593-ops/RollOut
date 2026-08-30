/**
 * The image-model catalog and aspect-ratio tables. Adding a model later =
 * adding one entry here; the picker, chips and settings pill all render
 * from this data.
 */
import type { Aspect, Batch, ModelId, VideoModelId, VideoMode } from "../types";

export interface ModelInfo {
  id: ModelId;
  name: string;
  /** big letter shown in the picker icon tile */
  iconLetter: string;
  credits: number;
  badge?: "New" | "Beta";
  tags: string[]; // which filter chips match it
  description: string;
}

export const MODELS: ModelInfo[] = [
  {
    id: "nano-banana-pro",
    name: "Nano Banana Pro",
    iconLetter: "G",
    credits: 450,
    badge: "New",
    tags: ["Realistic"],
    description: "Top image quality, complex scenes, sharp detail.",
  },
  {
    id: "nano-banana-2",
    name: "Nano Banana 2",
    iconLetter: "G",
    credits: 333,
    tags: ["Realistic", "Fast"],
    description: "World knowledge, precise text, consistent characters, fast.",
  },
];

export const MODEL_FILTER_CHIPS = ["Realistic", "Upscaling", "Editing", "Fast", "Low Cost"];

export const DEFAULT_MODEL: ModelId = "nano-banana-2";
export const DEFAULT_ASPECT: Aspect = "9:16";
export const DEFAULT_BATCH: Batch = 1;

export function modelById(id: ModelId | undefined): ModelInfo {
  return MODELS.find((m) => m.id === id) ?? MODELS[1];
}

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

export function cycleBatch(b: Batch): Batch {
  return (b >= 4 ? 1 : b + 1) as Batch;
}

/* ------------------------------ video models ------------------------------ */

export interface VideoModelInfo {
  id: VideoModelId;
  name: string;
  iconLetter: string;
  credits: number;
  badge?: "New" | "Beta" | "Low priority";
  tags: string[];
  description: string;
  /** which clip lengths this model can produce */
  durations: number[];
}

export const VIDEO_MODELS: VideoModelInfo[] = [
  {
    id: "veo-3-1",
    name: "Veo 3.1",
    iconLetter: "V",
    credits: 620,
    badge: "Low priority",
    tags: ["Realistic"],
    description: "Cinematic motion, strong physics, native audio.",
    durations: [4, 6, 8],
  },
  {
    id: "omni-flash",
    name: "Omni Flash",
    iconLetter: "O",
    credits: 240,
    tags: ["Fast", "Low Cost"],
    description: "Quick drafts, flexible ingredient mixing, image + video refs.",
    durations: [4, 6, 8, 10],
  },
];

/** The ONE default video model — what a fresh generator is born with, runs as, and is shown as when its data has none (the user's decision, 2026-08-30; P6.3b). */
export const DEFAULT_VIDEO_MODEL: VideoModelId = "veo-3-1";
export const DEFAULT_VIDEO_MODE: VideoMode = "frames";
export const DEFAULT_DURATION = 8;

/** The model for an id — an unknown or missing id shows the ONE default (`DEFAULT_VIDEO_MODEL`, by id, never by list position; P6.3b). */
export function videoModelById(id: VideoModelId | undefined): VideoModelInfo {
  return VIDEO_MODELS.find((m) => m.id === id) ?? VIDEO_MODELS.find((m) => m.id === DEFAULT_VIDEO_MODEL)!;
}

/** Clamp a duration to what the model supports (used when switching models). */
export function clampDuration(model: VideoModelId, durationSec: number): number {
  const list = videoModelById(model).durations;
  return list.includes(durationSec) ? durationSec : list[list.length - 1];
}

/** Card size for generated-video previews (vertical, like the ad format). */
export const VIDEO_CARD = ASPECT_CARD["9:16"];
export const VIDEO_RENDER = ASPECT_RENDER["9:16"];

/** Can this generator accept VIDEO files as references right now? */
export function videoRefsAllowed(model: VideoModelId, mode: VideoMode): boolean {
  return model === "omni-flash" && mode === "ingredients";
}
