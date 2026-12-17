/**
 * The kit-side model/aspect catalog surface (FP1-1, task 7 — the I15 sweep).
 * What used to be `src/gen/models.ts` split in two: the provider-agnostic
 * tables live HERE, and every model-specific question (labels, credits,
 * durations, reference rules, the price a request costs — `quoteFor`) is
 * answered from the provider's models.json — core never spells a model id again.
 */
import type { Aspect, Batch, VideoMode } from "../../types";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import type { PriceQuote, PriceUnit } from "../../kernel/protocol/commands";
import type { ModelEntry } from "./provider";
import { getGenerationProvider, listGenerationProviders } from "./registry";
import { providerRuntime } from "./runtime";
import { generatorTypeId } from "./nodeTypes";

/* ------------------------- agnostic layout tables ------------------------- */

export const ASPECTS: Aspect[] = ["16:9", "4:3", "1:1", "3:4", "9:16"];

// a result card's box is its manifest's size rule (src/canvas/nodeManifests.ts RESULT_BOX — createNode derives it), never a table here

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

/* ------------------------------ the price ------------------------------ */

/**
 * What a request to a provider's model costs, from its catalog entry's `price` (the spend gate's quote for gen.run and
 * the plan's generate): `count` pictures or clips, each `seconds` long for a per-second price. The amount is null — not
 * known, so only a person can run it — when the provider or the model is unknown, the entry has no price, or a
 * per-second price is asked without the seconds. The model is matched by its exact APP id (an unknown id goes on the
 * wire as it is, so it is never priced as another model). A provider that spends nothing real (`simulated`, the replay
 * provider) gets quotes marked `simulated: true` — a person still approves them, and reads that nothing is spent.
 *
 * `kind` is the kind of the request (an image or a video): a model of the OTHER kind — or one the catalog does not
 * list — does not fit it, and the price is not known (a video request naming a free picture model is never priced 0).
 * The price is the one of what the provider REALLY sends: the active provider's runtime answers which of its models
 * that is (`pricedModel` — in test mode its cheap tier; see runtime.ts); only the quote changes, never the request.
 * The quote is in the unit of that model's price (`price.unit`: credits or usd) — a quote that is not known says
 * credits unless the model names another unit.
 */
export function quoteFor(providerId: string, modelId: string, o: { count: number; seconds?: number; kind?: "image" | "video" }): PriceQuote {
  const provider = getGenerationProvider(providerId);
  const entry = provider?.models.find((m) => m.id === modelId);
  const count = Math.max(0, o.count);
  const plural = count === 1 ? "" : "s";
  const each = o.seconds !== undefined ? `, ${o.seconds} s${count === 1 ? "" : " each"}` : "";
  const simulated = provider?.simulated === true ? { simulated: true } : {};
  const unknown = (items: string, unit: PriceUnit = "credits"): PriceQuote => ({ amount: null, unit, items, ...simulated });
  if (o.kind !== undefined && entry?.kind !== o.kind) {
    // a model that does not make this kind of media: what would be sent is not what any price says
    return unknown(entry ? `${count} ${o.kind}${plural} asked of ${entry.label}, a ${entry.kind} model: it does not fit the request` : `${count} ${o.kind}${plural} asked of model "${modelId}", which the provider does not list: it does not fit the request`);
  }
  if (!entry) return unknown(`${count} request${plural} for model "${modelId}"${each}`);
  // price what is SENT: the active provider's own rule names the model it really sends (its test mode's cheap tier)
  const active = listGenerationProviders()[0]?.id === providerId;
  const sentId = active ? (providerRuntime().pricedModel?.(entry.kind, modelId) ?? modelId) : modelId;
  const sent = sentId === entry.id ? entry : provider?.models.find((m) => m.id === sentId && m.kind === entry.kind);
  const sentAs = sent === entry ? "" : sent ? ` (sent as ${sent.label})` : ` (sent as "${sentId}", which the catalog does not list)`;
  const items = `${count} ${entry.label} ${entry.kind}${plural}${each}${sentAs}`;
  const p = sent?.price;
  if (!p || (p.perItem === undefined && p.perSecond === undefined)) return unknown(items, p?.unit);
  if (p.perSecond !== undefined && o.seconds === undefined) return unknown(items, p.unit);
  return { amount: count * ((p.perItem ?? 0) + (p.perSecond ?? 0) * (o.seconds ?? 0)), unit: p.unit, items, ...simulated };
}

/** The kind of a model id in the ACTIVE provider's catalog (undefined = the catalog does not list it) — the writers of a
 *  generator's model refuse an id of the other kind. */
export function catalogKindOf(modelId: string): "image" | "video" | undefined {
  return provider()?.models.find((m) => m.id === modelId)?.kind;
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
