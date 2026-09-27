/**
 * The generated result's LIVE body (the node standard S5 for results, rebuild
 * step F2b) — ONE body for `genImage` and `genVideo`. A generated take is
 * drawn by the node SHELL from its manifest (src/canvas/nodeManifests.ts):
 *
 * - its picture, the grade, and a video's clip on hover intent (revealed on
 *   its first decoded frame over the kept poster) and the poster's repair —
 *   CardMedia (src/media/card/), a shell layer;
 * - its name, the duration chip (a video) and, while it has no bytes, the
 *   model chip (`gen.modelChip`) — the overlay header;
 * - queued / running / failed / cancelled / interrupted — the status PLATE
 *   over the picture (a static glyph, the label, a failure's reason; Cancel
 *   on a live card: `run.cancel`);
 * - the "generated" tag, the note / like / pick / fullscreen / stack badges
 *   (the buttons on a live, ready card), the dimmed look of an unpicked take
 *   (`is-dimmed`), the ports.
 *
 * What is left for the body is the card's tooltip: the prompt it was made
 * from (else its name). A still card has no body at all — it is its picture.
 */
import type { LiveBodyProps } from "../shell/types";

/** the card's tooltip: the prompt, else the name (pure) */
export function resultTooltip(d: Readonly<Record<string, unknown>>): string {
  const prompt = typeof d.prompt === "string" ? d.prompt.trim() : "";
  if (prompt) return prompt;
  return typeof d.name === "string" ? d.name : "";
}

export function ResultLive({ data }: LiveBodyProps) {
  return <div className="result-live" title={resultTooltip(data)} />;
}
