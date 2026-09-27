/**
 * What a sequence card shows about its timeline — the card's PLUGIN FACTS
 * (the node standard S8). The facts provider (facts.ts) computes one summary
 * per card from the Studio's documents and the current card, and the graph
 * index hands it to the card as `facts.ext[SEQ_FACTS]`: the card itself never
 * subscribes to the Studio's store (the old card ran a `useTimeline` selector
 * and a `useSequenceNodes` selector per card).
 *
 * Also here: the header's chips function (`seq.chips` — "current" while the
 * strip under the canvas shows this card's sequence; it replaces the second
 * glow ring) and the lanes strip's one-element background.
 *
 * Pure: no store, no DOM (tests/sequenceDeck.test.ts).
 */
import type { Chip } from "../../kernel/protocol/nodeUi";
import type { NodeLike } from "../../kernel/registry/nodeTypes";
import { allClipsDeep, docDuration, type TimelineDoc, type TrackKind } from "../studio/timeline/model";
import { formatDuration } from "../../utils/format";
import { DECK_FALLBACK_RATIO, DECK_MAX } from "./deck";

/** the key of the card's summary in `facts.ext` (the provider's id) */
export const SEQ_FACTS = "seq.summary";
/** the header's chips function (registered in activate() before the node type) */
export const SEQ_CHIPS_ID = "seq.chips";

/** one lane of the strip under the deck: its kind, and whether it holds a clip */
export interface SeqLane {
  kind: TrackKind;
  filled: boolean;
}

/** one fanned poster: the clip it stands for, and its poster's blob key */
export interface SeqPoster {
  clipId: string;
  posterKey: string;
}

export interface SeqSummary {
  /** the sequence document's name ("" when it is gone) */
  name: string;
  durationSec: number;
  /** every clip, compound insides included */
  clipCount: number;
  trackCount: number;
  /** the first DECK_MAX tracks, top to bottom */
  tracks: SeqLane[];
  /** the first DECK_MAX clips that carry a poster, in timeline order */
  posters: SeqPoster[];
  /** the document's width / height (a 16:9 sequence fans landscape cards) */
  ar: number;
  /** the strip under the canvas shows this card's sequence */
  current: boolean;
  /** the card names no document any more ("Rebuild the timeline") */
  gone: boolean;
}

const base = new WeakMap<TimelineDoc, Omit<SeqSummary, "current" | "gone">>();

/** A card's summary from its document (undefined = gone) and whether it is the current card (pure; memoised per document object). */
export function seqSummary(doc: TimelineDoc | undefined, current: boolean): SeqSummary {
  if (!doc) return { name: "", durationSec: 0, clipCount: 0, trackCount: 0, tracks: [], posters: [], ar: DECK_FALLBACK_RATIO, current, gone: true };
  let b = base.get(doc);
  if (!b) {
    const clips = allClipsDeep(doc);
    const posters: SeqPoster[] = [];
    for (const c of clips) {
      if (posters.length >= DECK_MAX) break;
      if (typeof c.posterKey === "string" && c.posterKey) posters.push({ clipId: c.id, posterKey: c.posterKey });
    }
    b = {
      name: doc.name,
      durationSec: docDuration(doc),
      clipCount: clips.length,
      trackCount: doc.tracks.length,
      tracks: doc.tracks.slice(0, DECK_MAX).map((t) => ({ kind: t.kind, filled: t.clips.length > 0 })),
      posters,
      ar: doc.width > 0 && doc.height > 0 ? doc.width / doc.height : DECK_FALLBACK_RATIO,
    };
    base.set(doc, b);
  }
  return { ...b, current, gone: false };
}

const isSummary = (v: unknown): v is SeqSummary => typeof v === "object" && v !== null && Array.isArray((v as SeqSummary).posters) && Array.isArray((v as SeqSummary).tracks);

/** The summary a card's plugin facts carry, or null before the provider answered (pure). */
export function readSeqSummary(ext: Readonly<Record<string, unknown>> | undefined): SeqSummary | null {
  const v = ext?.[SEQ_FACTS];
  return isSummary(v) ? v : null;
}

/** The header's chips: "current" while the strip under the canvas shows this card's sequence (pure). */
export function seqChips(_node: NodeLike, ext?: Readonly<Record<string, unknown>>): readonly Chip[] {
  return readSeqSummary(ext)?.current ? [{ id: "current", label: "current", tone: "accent", title: "The strip under the canvas shows this sequence" }] : [];
}

/** the facts row: "0:42 · 5 clips · 2 tracks" ("—" for a card whose timeline is gone) (pure) */
export function factsLine(s: SeqSummary | null): string {
  if (!s || s.gone) return "—";
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${formatDuration(s.durationSec) || "0:00"} · ${plural(s.clipCount, "clip")} · ${plural(s.trackCount, "track")}`;
}

const LANE_COLOR: Readonly<Record<TrackKind, string>> = { video: "var(--video)", audio: "var(--accent)", text: "var(--note)" };
/** a lane's bar and the gap under it, px */
export const LANE_BAR = 2;
export const LANE_GAP = 1;
/** the lanes' inset from the card's sides and from the top of the strip, px */
const LANE_INSET_X = 10;
const LANE_INSET_Y = 2;

/**
 * The card's foot — the lanes strip (`lanesH` px: a bar per track, top to bottom, an empty track's bar faint) over
 * the facts row, with the hairline between them — as ONE element's layered background (the old card drew an `<i>`
 * per track, a strip and a foot row) (pure).
 */
export function footBackground(tracks: readonly SeqLane[], lanesH: number): string {
  const lanes = tracks.map((t, i) => {
    const c = LANE_COLOR[t.kind] ?? LANE_COLOR.video;
    const color = t.filled ? c : `color-mix(in srgb, ${c} 35%, transparent)`;
    return `linear-gradient(${color}, ${color}) ${LANE_INSET_X}px ${LANE_INSET_Y + i * (LANE_BAR + LANE_GAP)}px / calc(100% - ${2 * LANE_INSET_X}px) ${LANE_BAR}px no-repeat`;
  });
  const rule = `linear-gradient(var(--border), var(--border)) 0 ${lanesH}px / 100% 1px no-repeat`;
  return [...lanes, rule].join(", ");
}
