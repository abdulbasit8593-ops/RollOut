/**
 * The sequence card's LIVE body (the node standard S8): the still's face
 * (SequenceStill.tsx — the fanned deck, the lanes, the facts row, laid out
 * from the box) plus what a live card does:
 *
 *   - an empty sequence's "Add videos" is a button (seq.pickVideos: the popup
 *     of this canvas's ready videos);
 *   - a card whose timeline is gone gets "Rebuild the timeline"
 *     (seq.setCurrent gives it an empty document again — never a dead card);
 *   - a double-click makes the card the CURRENT sequence (seq.setCurrent: the
 *     strip under the canvas opens on it, the Inspector plays it).
 *
 * The card holds no player: the Inspector's preview aside is the sequence's
 * player (SequencePreview.tsx — one driver app-wide).
 */
import type { LiveBodyProps } from "../../canvas/shell/types";
import { run } from "../../commands/ui";
import { SequenceFace, STAGE_CALL, stageKind } from "./SequenceStill";
import { deckStage } from "./deck";
import { readSeqSummary } from "./summary";

export function SequenceLive(p: LiveBodyProps) {
  const s = readSeqSummary(p.facts.ext);
  const kind = stageKind(s);
  const name = s?.name || (typeof p.data.name === "string" && p.data.name) || "Sequence";
  const call =
    kind === "empty" || kind === "gone" ? (
      <button
        className="seq-call nodrag"
        style={{ top: deckStage(p.body).h / 2 }}
        data-kind={kind}
        title={kind === "gone" ? "Its timeline was deleted — make a fresh one for this card" : "Add videos of this canvas to the sequence"}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          void (kind === "gone" ? run("seq.setCurrent", { nodeId: p.id }) : run("seq.pickVideos", { sequenceNodeId: p.id }));
        }}
      >
        {STAGE_CALL[kind]}
      </button>
    ) : undefined;
  return (
    <div className="seq-live" title={`${name} — double-click to edit it under the canvas; right-click for more`} onDoubleClick={() => void run("seq.setCurrent", { nodeId: p.id })}>
      <SequenceFace id={p.id} facts={p.facts} body={p.body} call={call} />
    </div>
  );
}
