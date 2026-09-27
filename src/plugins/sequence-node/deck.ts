/**
 * The sequence card's DECK (the node standard S8): up to five clip posters
 * fanned like a hand of cards, laid out from the STAGE — the card's body minus
 * the lanes strip and the facts row — never from a CSS width. Every number
 * comes from the box, so a card of ANY stored size shows its whole deck: each
 * card's rotated bounding box stays inside the stage minus its padding (the
 * old deck had fixed 118 / 58 px poster widths and 12 / 18 px stage padding,
 * so an older 320 x 196 card cut it).
 *
 * The fan is today's: each card turns by min(5°, 14° / n) more than the one
 * before, centred on the middle card. The cards are as tall as the stage
 * allows while
 *   - the outermost card's rotated box fits the stage's height, and
 *   - the fan still spreads: neighbours sit at least MIN_SPREAD of a card's
 *     width apart (at most MAX_SPREAD), so a deck always reads as several cards.
 * Every constraint is linear in the card's height, so the largest height that
 * meets them all is computed directly (the spec's "shrink by 6 % until it
 * fits", solved exactly).
 *
 * Pure: no DOM, no React (tests/sequenceDeck.test.ts).
 */
import type { Rect } from "../../kernel/registry/nodeGeometry";

/** one fanned card: its centre in stage px, its size, its rotation in degrees */
export interface DeckCard {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
}

/** at most this many posters in a deck */
export const DECK_MAX = 5;
/** the stage's inner padding, px: no card reaches closer to its edge */
export const DECK_PAD = 10;
/** the facts row under the lanes ("0:42 · 5 clips · 2 tracks"), px */
export const DECK_FACTS_H = 26;
/** the lanes strip under the deck (a bar per track), px */
export const DECK_LANES_H = 18;
/** neighbours in the fan: at most this share of a card's width apart… */
const MAX_SPREAD = 0.45;
/** …and at least this share (today's fan: 19 px on 118 px cards) */
const MIN_SPREAD = 0.16;
/** a deck's ratio is clamped here (a panorama or a sliver sequence still fans inside its box) */
const RATIO_MIN = 0.25;
const RATIO_MAX = 4;
/** the ratio of a sequence whose size is unknown: the app's 9:16 */
export const DECK_FALLBACK_RATIO = 9 / 16;

/** the rotation step between neighbours, degrees (today's fan) */
export const deckRotStep = (n: number): number => Math.min(5, 14 / Math.max(1, n));

/** the axis-aligned box of a w x h card turned by `deg` degrees (pure) */
export function rotatedBox(w: number, h: number, deg: number): { w: number; h: number } {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  return { w: w * c + h * s, h: w * s + h * c };
}

/** the stage inside a card's body: the body's width, its height minus the lanes strip and the facts row (pure) */
export function deckStage(body: Pick<Rect, "w" | "h">): { w: number; h: number } {
  return { w: Math.max(0, body.w), h: Math.max(0, body.h - DECK_FACTS_H - DECK_LANES_H) };
}

const clampRatio = (ar: number): number => (Number.isFinite(ar) && ar > 0 ? Math.min(RATIO_MAX, Math.max(RATIO_MIN, ar)) : DECK_FALLBACK_RATIO);

/**
 * Lay out `n` cards of width / height ratio `ar` in a stage (pure). Every card's rotated box lies inside
 * [pad, stage - pad] on both axes; an empty list when there is nothing to lay out or no room at all.
 */
export function deckLayout(n: number, stage: { w: number; h: number }, ar: number, pad = DECK_PAD): DeckCard[] {
  const count = Math.max(0, Math.floor(n));
  const availW = stage.w - 2 * pad;
  const availH = stage.h - 2 * pad;
  if (count === 0 || !(availW > 0) || !(availH > 0)) return [];
  const ratio = clampRatio(ar);
  const step = deckRotStep(count);
  const outer = (step * (count - 1)) / 2;
  // the outermost card's rotated box per unit of height (the inner cards turn less, so theirs are smaller)
  const unit = rotatedBox(ratio, 1, outer);
  const gaps = count - 1;
  // height limits: the stage's height; the rotated box's height; the rotated box plus the smallest fan across the width
  const byWidth = availW / (unit.w + MIN_SPREAD * ratio * gaps);
  const h = Math.min(availH, availH / unit.h, byWidth) * (1 - 1e-9);
  const w = h * ratio;
  const bw = unit.w * h;
  const spread = gaps > 0 ? Math.min(MAX_SPREAD * w, (availW - bw) / gaps) : 0;
  const cards: DeckCard[] = [];
  for (let i = 0; i < count; i++) {
    const k = i - gaps / 2;
    cards.push({ cx: stage.w / 2 + k * spread, cy: stage.h / 2, w, h, rot: k * step });
  }
  return cards;
}
