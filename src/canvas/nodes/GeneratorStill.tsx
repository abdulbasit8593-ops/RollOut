/**
 * The generator card's STILL body (the node standard, F3) — both kinds, the
 * kind read from the manifest's out port. What a resting generator shows:
 * the prompt, clamped to the lines the prompt box holds, in the live
 * textarea's metrics and place (so a still ↔ live swap moves no letter), the
 * references chip where the live actions row keeps it, and the SETTINGS BAR
 * at the box's bottom edge drawn exactly as the live bar draws it — the same
 * pills (batch, model, duration, aspect, mode) in the same metrics, and the
 * library / copy / delete icons at its right as the BAR's own background
 * sprite (`.gen-bar-still`: one image, no element — the still budget is 16
 * and a video generator with its frame slots mounted spends it all). The bar
 * is always on show; only a SELECTED card's bar takes clicks.
 *
 * Pure: no store, no hook, no input (tests/nodeStandard.still.test.ts); at
 * most nine elements. The shell draws the box, the header (the model chip,
 * "2 running") and the ports.
 */
import type { BodyProps } from "../shell/types";
import { StillText } from "../shell/stillBodies";
import { hasCommand } from "../../commands/ui";
import { generatorKind, generatorSettings, promptPlaceholder, referencesLabel } from "./generatorSettings";

/** one prompt line, canvas px (styles.css `.gen-prompt`: 13 px type, line-height 19 px) */
export const GEN_PROMPT_LINE_PX = 19;
/** the rows under the prompt box (the actions row and the settings bar) plus the body's padding and gaps, canvas px */
export const GEN_BODY_ROWS_PX = 80;

/** How many whole prompt lines the prompt box of a body this tall shows (at least one). */
export function promptLines(bodyH: number): number {
  return Math.max(1, Math.floor((bodyH - GEN_BODY_ROWS_PX) / GEN_PROMPT_LINE_PX));
}

export function GeneratorStill({ data, manifest, facts, body }: BodyProps) {
  const s = generatorSettings(generatorKind(manifest), data);
  const video = s.kind === "video";
  const empty = s.prompt.trim() === "";
  const refs = referencesLabel(s, facts.refs);
  return (
    <>
      <StillText text={empty ? promptPlaceholder(s.kind) : s.prompt} lines={promptLines(body.h)} muted={empty} className="gen-prompt gen-still-prompt" />
      {refs && <span className="chip-info gen-still-refs">{refs}</span>}
      <div className={`gen-bar gen-bar-still${hasCommand("prompts.openPicker") ? " has-library" : ""}`}>
        <span className="gen-pill">{s.batch}x</span>
        <span className="gen-pill strong gen-model has-chev">{s.modelName}</span>
        {video && <span className="gen-pill has-chev">{s.durationSec}s</span>}
        <span className="gen-pill has-chev">{s.aspect}</span>
        {video && <span className="gen-pill has-chev">{s.mode === "frames" ? "Frames" : "Ingredients"}</span>}
      </div>
    </>
  );
}
