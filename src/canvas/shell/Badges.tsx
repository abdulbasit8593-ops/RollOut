/**
 * The card's corner badges (the node standard, S3 part 2), declared by the
 * manifest (`ui.badges`), drawn inside the box by the shell — a body never
 * draws one:
 * - `note`  — the texts of the notes wired into the card (graph facts: `facts.notes`);
 * - `stack` — ×N on the top card of a pile (`facts.stack`);
 * - `like` / `pick` / `fullscreen` — BUTTONS, on live cards only; each one
 *   dispatches its command (gen.toggleLike, gen.togglePick, media.fullscreen
 *   — I18). A still card that is liked or picked shows a static mark in their
 *   place (a pseudo-element of the badge row: `data-liked` / `data-picked`,
 *   zero elements), so the state never disappears when the pointer leaves.
 * A card in a collapsed pile (`data.stacked`) offers no buttons.
 */
import { memo } from "react";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { CornersOutIcon } from "@phosphor-icons/react/dist/csr/CornersOut";
import { HeartIcon } from "@phosphor-icons/react/dist/csr/Heart";
import type { BadgeId } from "../../kernel/protocol/nodeUi";
import type { StackInfo } from "../../state/canvasIndex";
import { run } from "../../commands/ui";

export interface BadgesProps {
  nodeId: string;
  badges: readonly BadgeId[] | undefined;
  notes: readonly string[];
  stack: StackInfo | null;
  liked: boolean;
  picked: boolean;
  stacked: boolean;
  live: boolean;
}

const press = (command: string, nodeId: string) => (e: React.MouseEvent) => {
  e.stopPropagation();
  void run(command, { nodeId });
};
const stop = (e: React.PointerEvent) => e.stopPropagation();

function BadgesInner({ nodeId, badges, notes, stack, liked, picked, stacked, live }: BadgesProps) {
  if (!badges || badges.length === 0) return null;
  const has = (b: BadgeId) => badges.includes(b);
  const note = has("note") && notes.length > 0;
  const pile = has("stack") && !!stack?.isTop;
  const actions = live && !stacked;
  const likeBtn = has("like") && actions;
  const pickBtn = has("pick") && actions;
  const likedMark = has("like") && !actions && liked;
  const pickedMark = has("pick") && !actions && picked;
  const fs = has("fullscreen") && actions;
  if (!note && !pile && !likeBtn && !pickBtn && !likedMark && !pickedMark && !fs) return null;
  return (
    <div className="ns-badges" data-liked={likedMark ? "" : undefined} data-picked={pickedMark ? "" : undefined}>
      {note && (
        <span className="ns-badge ns-badge-note" title={notes.join("\n\n")}>
          {notes.length > 1 ? notes.length : ""}
        </span>
      )}
      {pile && <span className="ns-badge ns-badge-stack">{stack!.count}</span>}
      {likeBtn && (
        <button className={`ns-badge ns-badge-btn nodrag${liked ? " is-on" : ""}`} title={liked ? "Unlike" : "Like"} onPointerDown={stop} onClick={press("gen.toggleLike", nodeId)}>
          <HeartIcon size={12} weight={liked ? "fill" : "regular"} />
        </button>
      )}
      {pickBtn && (
        <button className={`ns-badge ns-badge-btn nodrag${picked ? " is-on" : ""}`} title={picked ? "Unselect" : "Select this one"} onPointerDown={stop} onClick={press("gen.togglePick", nodeId)}>
          <CheckIcon size={12} weight="bold" />
        </button>
      )}
      {fs && (
        <button className="ns-badge ns-badge-btn nodrag" title="Fullscreen" onPointerDown={stop} onClick={press("media.fullscreen", nodeId)}>
          <CornersOutIcon size={12} />
        </button>
      )}
    </div>
  );
}

export const Badges = memo(BadgesInner);
