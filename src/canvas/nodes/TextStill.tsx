/**
 * A text label's STILL body (the node standard): the text as it sits on the
 * canvas — Excalidraw's handwriting (the Virgil font), no frame, no header,
 * no ports. ONE element in the SAME type metrics as the live body's textarea
 * (TextLive.tsx; styles.css `.txt-text`), so a still ↔ live swap leaves every
 * letter where it was. The box is the text's own measured size (the `auto`
 * rule with a width that follows the content). Pure: no store, no hook, no
 * input (tests/nodeStandard.still.test.ts).
 */
import type { BodyProps } from "../shell/types";

export const TEXT_PLACEHOLDER = "Type…";

export function TextStill({ data }: BodyProps) {
  const text = typeof data.text === "string" ? data.text : "";
  const empty = text === "";
  return <div className={`txt-text txt-still${empty ? " is-muted" : ""}`}>{empty ? TEXT_PLACEHOLDER : text}</div>;
}
