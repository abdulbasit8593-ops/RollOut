/**
 * The sequence card's STILL body (the node standard S8), and the pure pieces
 * its live body (SequenceLive.tsx) draws too, so a still ↔ live swap moves
 * nothing. The shell draws the card: the bar header (the Stack icon, the
 * card's name, the "current" chip — `seq.chips` in summary.ts), the note
 * badge, the ports (videos in, the sequence out). This body draws the
 * sequence itself, from the card's plugin facts (`facts.ext["seq.summary"]`,
 * facts.ts) and its BOX:
 *
 *   the stage     the clips' posters fanned like a deck — `deckLayout(n, stage, ar)`
 *                 from the body (never a CSS width), each poster ONE `<img>`
 *                 through the card media pipeline (CardPictureImg: the thumbnail
 *                 tier, decode before swap, the card's own priority)
 *   the foot      the lanes (a bar per track) over the facts row ("0:42 ·
 *                 5 clips · 2 tracks") — ONE element: a layered background
 *                 and a line of text
 *
 * A sequence with no clips shows "Add videos"; a card whose timeline is gone
 * shows "Rebuild the timeline" (the live body makes them buttons).
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook but useMemo, no
 * input or player.
 */
import { useMemo, type ReactNode } from "react";
import type { BodyProps } from "../../canvas/shell/types";
import { CardPictureImg } from "../../media/card/CardPicture";
import { deckLayout, deckStage, DECK_FACTS_H, DECK_LANES_H, type DeckCard } from "./deck";
import { factsLine, footBackground, readSeqSummary, type SeqSummary } from "./summary";

/** the colour behind a poster that has not arrived (a token: the theme decides) */
const POSTER_BACK = "var(--panel-3)";

/** what the stage holds: the fanned posters, an empty sequence's call to add videos, or a gone timeline's call to rebuild (pure) */
export type StageKind = "deck" | "blank" | "empty" | "gone";

export function stageKind(s: SeqSummary | null): StageKind {
  if (!s || s.gone) return "gone";
  if (s.clipCount === 0) return "empty";
  return s.posters.length > 0 ? "deck" : "blank";
}

/** the words of the empty / gone stage's call (the live body's button says the same) */
export const STAGE_CALL: Readonly<Record<"empty" | "gone", string>> = { empty: "Add videos", gone: "Rebuild the timeline" };

const cardStyle = (c: DeckCard, i: number) => ({ left: c.cx - c.w / 2, top: c.cy - c.h / 2, width: c.w, height: c.h, transform: `rotate(${c.rot}deg)`, zIndex: i });

/** The stage and the foot (the lanes, the facts row) — shared by the still and the live body; `call` replaces the static call label (the live button). */
export function SequenceFace({ id, facts, body, call }: Pick<BodyProps, "id" | "facts" | "body"> & { call?: ReactNode }) {
  const s = readSeqSummary(facts.ext);
  const kind = stageKind(s);
  const stage = deckStage(body);
  const cards = useMemo(() => (s && (kind === "deck" || kind === "blank") ? deckLayout(kind === "deck" ? s.posters.length : 1, deckStage(body), s.ar) : []), [s, kind, body]);
  return (
    <>
      {/* a deck with no room at all (a body smaller than the padding) lays out no cards: nothing to fan, never a crash */}
      {kind === "deck" &&
        cards.map((c, i) => (
          <CardPictureImg
            key={s!.posters[i].clipId}
            owner={`seq:${id}:${s!.posters[i].clipId}`}
            priorityFrom={id}
            sourceKey={s!.posters[i].posterKey}
            avgColor={POSTER_BACK}
            cssLongEdge={Math.max(c.w, c.h)}
            zoomAware
            className="seq-deck-card"
            style={cardStyle(c, i)}
          />
        ))}
      {kind === "blank" && cards[0] && <i className="seq-deck-card is-blank" style={cardStyle(cards[0], 0)} />}
      {(kind === "empty" || kind === "gone") &&
        (call ?? (
          <span className="seq-call" style={{ top: stage.h / 2 }} data-kind={kind}>
            {STAGE_CALL[kind]}
          </span>
        ))}
      <div className="seq-foot" style={{ height: DECK_LANES_H + DECK_FACTS_H, paddingTop: DECK_LANES_H + 1, background: footBackground(s?.tracks ?? [], DECK_LANES_H) }}>
        {factsLine(s)}
      </div>
    </>
  );
}

export function SequenceStill(p: BodyProps) {
  return <SequenceFace id={p.id} facts={p.facts} body={p.body} />;
}
