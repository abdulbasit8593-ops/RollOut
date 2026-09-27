/**
 * cardMediaOf (the card media standard R2): the ONE description of what a
 * card shows — decided from the node's own `data` and its node type's
 * manifest (`ui.media`), never from a type id and never from other nodes.
 * CardMedia / CardPicture / CardWave draw from it; a node component never
 * derives a picture key, a clip handle or a hover rule itself.
 *
 * Where the manifest declares no `ui.media` (a node type that has not moved
 * onto the node shell yet, an apiVersion-1 plugin), the media the manifest's
 * out port carries decides (`mediaTypeOf`): an image shows its own bytes
 * (`self` — a probed image's poster still wins), a video its poster with the
 * clip on hover, a sound its waveform, anything else nothing.
 *
 * Pure (reads only the node-type registry) and memoised per `data` object,
 * so a card that re-renders with the same data gets the same answer object.
 */
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { pictureSourceKey, type PictureFrom } from "../../kernel/media/pictureKeys";
import { handleOf, isMediaSettled } from "../../kernel/media/pool";
import type { MediaHandle } from "../../kernel/protocol/media";
import { adjustOf, isEffective, type AdjustParams } from "../grade/schema";
import { clipDuration } from "../editSchema";

/** a card's colour when it carries no average colour (one constant for every card surface) */
export const CARD_FALLBACK_COLOR = "#3a3a3a";

export type CardMediaKind = "video" | "image" | "audio";

export interface CardMediaSource {
  /** the media the card carries (manifest-decided); null = none */
  kind: CardMediaKind | null;
  /** where the still comes from (the manifest's ui.media.picture, or the default for `kind`) */
  picture: PictureFrom;
  /** the blob key holding the card's 1280 picture (its poster, or an image's own bytes); null = colour only */
  pictureKey: string | null;
  /** the clip the hover plays: a READY video's handle; null otherwise */
  clip: MediaHandle | null;
  /** the sound a waveform card draws: a READY audio card's handle; null otherwise */
  sound: MediaHandle | null;
  /** the clip's length in source seconds, when known */
  durationSec: number | null;
  /** the stored trim window (source seconds), when the card has one */
  trim: { inSec: number; outSec: number } | null;
  /** data.avgColor, else CARD_FALLBACK_COLOR */
  avgColor: string;
  /** width / height when both are known */
  aspect: number | null;
  /** the stored grade when it changes pixels (and the manifest does not opt out); null = draw the plain picture */
  adjust: AdjustParams | null;
  /** the media facts are settled (`isMediaSettled`: metadata read, not broken — never a status word); the handle is `clip` / `sound` */
  ready: boolean;
  /** an inline video on hover intent; "none" for a stacked card */
  hover: "video" | "none";
  /** draw the persisted waveform (sound cards) */
  wave: boolean;
  /** how the picture fills the body */
  fit: "cover" | "contain";
  /** a video whose poster can be decoded again from its clip bytes */
  repair: { blobKey: string; posterKey: string } | null;
}

export interface CardMediaNode {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const pos = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

function defaultPicture(kind: CardMediaKind | null): PictureFrom {
  return kind === "image" ? "self" : kind === "video" ? "poster" : "none";
}

function derive(node: CardMediaNode): CardMediaSource {
  const d = node.data ?? {};
  const ui = getNodeType(node.type)?.ui.media;
  const kind = mediaTypeOf({ id: node.id, type: node.type, data: d });
  const wave = ui?.wave ?? kind === "audio";
  // a sound card draws its waveform, never a picture (one manifest serves an asset's every kind)
  const picture = wave && kind === "audio" ? "none" : (ui?.picture ?? defaultPicture(kind));
  const ready = isMediaSettled(d);
  const pictureKey = ready ? pictureSourceKey(d, picture) : null;
  const handle = ready ? handleOf(d as { blobKey?: string; path?: string; ephemeral?: boolean }) : null;
  const clip = kind === "video" ? handle : null;
  const sound = kind === "audio" ? handle : null;
  const w = pos(d.width);
  const h = pos(d.height);
  const t = d.trim as { inSec?: unknown; outSec?: unknown } | undefined;
  const trim = t && typeof t.inSec === "number" && typeof t.outSec === "number" && t.outSec > t.inSec ? { inSec: t.inSec, outSec: t.outSec } : null;
  const graded = ui?.grade !== false && d.adjust !== undefined ? adjustOf(d.adjust) : null;
  const hoverWanted = ui?.hover ?? (kind === "video" ? "video" : "none");
  const blobKey = str(d.blobKey);
  const posterKey = str(d.posterKey);
  return {
    kind,
    picture,
    pictureKey,
    clip,
    sound,
    durationSec: clipDuration(d as { durationSec?: number; mediaDurationSec?: number }),
    trim,
    avgColor: str(d.avgColor) ?? CARD_FALLBACK_COLOR,
    aspect: w && h ? w / h : null,
    adjust: graded && isEffective(graded) ? graded : null,
    ready,
    hover: d.stacked === true || !clip ? "none" : hoverWanted,
    wave,
    fit: ui?.fit ?? "cover",
    repair: kind === "video" && blobKey && posterKey ? { blobKey, posterKey } : null,
  };
}

const memo = new WeakMap<object, { type: string | undefined; id: string; manifest: unknown; out: CardMediaSource }>();

/** what a card shows — the one derivation (memoised per data object, type and manifest) */
export function cardMediaOf(node: CardMediaNode): CardMediaSource {
  const data = node.data ?? {};
  const manifest = getNodeType(node.type);
  const hit = memo.get(data);
  if (hit && hit.type === node.type && hit.id === node.id && hit.manifest === manifest) return hit.out;
  const out = derive(node);
  memo.set(data, { type: node.type, id: node.id, manifest, out });
  return out;
}

/**
 * A mirrored sound card (`ui.media.sourceFallback` — the Audio card) that carries no bytes of its own draws its
 * SOURCE card's (`facts.source`, the card `data.sourceNodeId` names): an Audio card made before its bytes were
 * mirrored onto it. The same object back when nothing falls back (pure).
 */
export function withSourceFallback(src: CardMediaSource, fallback: { handle: MediaHandle | null; durationSec?: number } | null | undefined): CardMediaSource {
  if (src.kind !== "audio" || src.sound || !src.ready || !fallback?.handle) return src;
  return { ...src, sound: fallback.handle, durationSec: src.durationSec ?? fallback.durationSec ?? null };
}
