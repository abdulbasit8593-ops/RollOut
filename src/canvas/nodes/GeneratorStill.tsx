/**
 * The generator card's STILL body (the node standard, F3) — both kinds, the
 * kind read from the manifest's out port. What a resting generator shows:
 * the prompt, clamped to the lines the prompt box holds, in the live
 * textarea's metrics and place (so a still ↔ live swap moves no letter), and
 * the settings bar at the box's bottom edge as ONE static line ("2 refs · 1x ·
 * Model · 9:16 · 8s · Frames") in the live bar's metrics. Pure: no store, no hook but useMemo, no input
 * (tests/nodeStandard.still.test.ts); two elements. The shell draws the box,
 * the header (the name, the model and "2 running" chips), the ports and the
 * note badge.
 */
import type { BodyProps } from "../shell/types";
import { StillText } from "../shell/stillBodies";
import { generatorKind, generatorSettings, promptPlaceholder, settingsLine } from "./generatorSettings";

/** one prompt line, canvas px (styles.css `.gen-prompt`: 13 px type, line-height 19 px) */
export const GEN_PROMPT_LINE_PX = 19;
/** the rows under the prompt box (the actions row and the settings pill) plus the body's padding and gaps, canvas px */
export const GEN_BODY_ROWS_PX = 80;

/** How many whole prompt lines the prompt box of a body this tall shows (at least one). */
export function promptLines(bodyH: number): number {
  return Math.max(1, Math.floor((bodyH - GEN_BODY_ROWS_PX) / GEN_PROMPT_LINE_PX));
}

export function GeneratorStill({ data, manifest, facts, body }: BodyProps) {
  const s = generatorSettings(generatorKind(manifest), data);
  const empty = s.prompt.trim() === "";
  return (
    <>
      <StillText text={empty ? promptPlaceholder(s.kind) : s.prompt} lines={promptLines(body.h)} muted={empty} className="gen-prompt gen-still-prompt" />
      <div className="gen-bar gen-bar-still">{settingsLine(s, facts.refs)}</div>
    </>
  );
}
