/**
 * The Word-timeline card's STILL body (the node standard S7). The card is a
 * VIDEO card drawn by the shell: the mirrored poster (contain) and the clip on
 * hover intent (CardMedia), the bar header with the language / word-count /
 * vocals chips (chips.ts), the note and fullscreen badges, the ports. The body
 * is the word strip in the 64 px row under the picture (`ui.size.chrome.bottom`):
 *
 * - the axis: every word a block, painted ONCE into a cached bitmap
 *   (wordStrip.ts) and copied into this `<canvas>` when it mounts — a callback
 *   ref, no effect, no span per word;
 * - the readout: the time and the spoken word (at rest: 0 and "…").
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook but useMemo;
 * two elements (the readout row is also the strip's background). The live body (TranscriptLive.tsx) is the same strip plus
 * the lit layers that follow the hover clock, and Copy SRT.
 */
import { useMemo } from "react";
import type { BodyProps } from "../../../canvas/shell/types";
import { fmtTime } from "../../../inspector/format";
import type { Word } from "../transcript";
import { paintWordStrip, STRIP_PAD_X } from "./wordStrip";

export interface StripData {
  words: readonly Word[];
  durationSec: number | undefined;
}

const NO_WORDS: readonly Word[] = Object.freeze([]);

/** the card's words and clip length (pure) */
export function stripData(d: Readonly<Record<string, unknown>>): StripData {
  const words = Array.isArray(d.words) ? (d.words as Word[]) : NO_WORDS;
  const dur = typeof d.mediaDurationSec === "number" ? d.mediaDurationSec : typeof d.durationSec === "number" ? d.durationSec : undefined;
  return { words, durationSec: dur };
}

/** the <canvas> of the axis, painted from the cache on mount (a callback ref — the still tier runs no effect) */
export function StripAxis({ nodeId, strip, boxW }: { nodeId: string; strip: StripData; boxW: number }) {
  const paint = useMemo(
    () => (c: HTMLCanvasElement | null) => {
      if (c) paintWordStrip(c, nodeId, strip.words, strip.durationSec, boxW - 2 * STRIP_PAD_X);
    },
    [nodeId, strip.words, strip.durationSec, boxW],
  );
  return <canvas ref={paint} className="py-strip-axis" />;
}

export function TranscriptStill({ id, data, box }: BodyProps) {
  const strip = stripData(data);
  return (
    <>
      <StripAxis nodeId={id} strip={strip} boxW={box.w} />
      <div className="py-strip-now" data-time={fmtTime(0)}>
        {strip.words.length ? "…" : "no words"}
      </div>
    </>
  );
}
