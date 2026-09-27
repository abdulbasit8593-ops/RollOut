/**
 * The text note's STILL body (the node standard, F1): the note's text as the
 * resting card shows it — pre-wrapped, clamped to the lines its box holds, in
 * the SAME type metrics as the live textarea (TextNode.tsx), so a still ↔ live
 * swap leaves every letter where it was. Pure: no store, no hook but useMemo,
 * no input (tests/nodeStandard.still.test.ts); one element.
 */
import type { BodyProps } from "../shell/types";
import { StillText } from "../shell/stillBodies";

/** one line of note text, canvas px (styles.css `.note-text`: 12.5 px type) */
export const NOTE_LINE_PX = 18;
/** the note text's top + bottom padding, canvas px */
export const NOTE_PAD_Y = 8;
export const NOTE_PLACEHOLDER = "Write the note…";

/** How many whole lines of note text a body of this height shows (at least one). */
export function noteLines(bodyH: number): number {
  return Math.max(1, Math.floor((bodyH - NOTE_PAD_Y) / NOTE_LINE_PX));
}

export function NoteStill({ data, body }: BodyProps) {
  const text = typeof data.text === "string" ? data.text : "";
  const empty = text.trim() === "";
  return <StillText text={empty ? NOTE_PLACEHOLDER : text} lines={noteLines(body.h)} muted={empty} className="note-text" />;
}
