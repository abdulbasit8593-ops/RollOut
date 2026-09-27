/**
 * The Audio card's STILL body (the node standard S7). The shell draws the
 * card: the bar header (the name, the muted / speed / volume / length chips —
 * chips.ts), the persisted waveform (CardMedia's CardWave, its lit part while
 * the Inspector plays this card), the note badge and the ports. What is left
 * is the footer line: where the sound came from — or, when neither the card
 * nor its video carries bytes any more, that the video is gone.
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook but useMemo, one
 * element. The live body (AudioLive.tsx) is the same line plus the card's
 * tooltip.
 */
import { handleOf } from "../../../kernel/media/pool";
import type { BodyProps } from "../../../canvas/shell/types";

/** the footer's words: the video it came from, "extracted audio", or the gone source (pure) */
export function audioFooter(p: Pick<BodyProps, "data" | "facts">): { text: string; gone: boolean } {
  const own = handleOf(p.data as { blobKey?: string; path?: string; ephemeral?: boolean });
  const src = p.facts.source;
  if (!own && !src?.handle) return { text: "The video this audio came from is gone.", gone: true };
  return { text: src ? `from ${src.name ?? "its video"}` : "extracted audio", gone: false };
}

export function AudioStill(p: BodyProps) {
  const f = audioFooter(p);
  return <div className={`py-audio-foot${f.gone ? " is-gone" : ""}`}>{f.text}</div>;
}
