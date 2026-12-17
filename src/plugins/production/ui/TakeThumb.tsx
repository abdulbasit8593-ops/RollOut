/**
 * One take as a thumbnail, 72 px tall, through the card media layer:
 * CardPicture over the take's colour, off the canvas (`zoomAware={false}`),
 * under its own scheduler owner `storyboard:<takeId>:<useId>`. The picture is
 * what the card media standard allows — an image take's stored bytes, a video
 * take's stored poster (`settings.posterKey`, when its maker kept one) — never
 * a file read from disk; a take with no picture shows its colour, and the one
 * player shows the take itself. A take with no file is a gray box that says
 * "missing". The take number and the badge (✓, ✓T, pick, redo, kit …) are CSS
 * (`data-n`, `data-badge`), never elements: a thumbnail is at most three.
 */
import { memo, useId, useMemo } from "react";
import { CardPicture } from "../../../media/card/CardPicture";
import { cardMediaFrom } from "../../../media/card/cardMediaOf";
import { PRIORITY } from "../../../kernel/media/scheduler";
import type { PartKind, Take } from "../../../kernel/protocol/harness";
import { hasPicture, PART_LABEL, type TakeCell } from "./derive";
import { select } from "./storyboardStore";

export const THUMB_H = 72;

/** the thumbnail's width: the take's own shape when known, else the plan's format, kept between 40 and 128 px */
export function thumbWidth(take: Take, aspect: number): number {
  const ar = take.width && take.height ? take.width / take.height : aspect;
  return Math.round(Math.min(128, Math.max(40, THUMB_H * ar)));
}

/** a poster its maker stored for the take (kept in the take's settings), when there is one */
function posterKeyOf(take: Take): string | null {
  const k = take.settings.posterKey;
  return typeof k === "string" && k ? k : null;
}

function titleOf(cell: TakeCell, part: PartKind): string {
  const t = cell.take;
  const lines = [`${PART_LABEL[part]} take ${t.n} · ${t.status === "arrived" ? t.kind : t.status}`];
  if (cell.badge) lines.push(cell.badge.title);
  for (const n of cell.notes) lines.push(`note: ${n}`);
  return lines.join("\n");
}

export const TakeThumb = memo(function TakeThumb({ cell, slotId, part, selected, aspect }: { cell: TakeCell; slotId: string; part: PartKind; selected: boolean; aspect: number }) {
  const uid = useId();
  const take = cell.take;
  const w = thumbWidth(take, aspect);
  const source = useMemo(
    () => cardMediaFrom({ kind: take.kind, handle: take.handle ?? null, posterKey: posterKeyOf(take), width: take.width ?? null, height: take.height ?? null, durationSec: take.durationSec ?? null, avgColor: "var(--bg-deep)", hover: false }),
    [take],
  );
  const pictured = hasPicture(cell);
  return (
    <button
      type="button"
      className={`sb-take${selected ? " is-selected" : ""}${pictured ? "" : " is-empty"}`}
      style={{ width: w }}
      data-n={`t${take.n}`}
      data-badge={cell.badge?.text}
      data-tone={cell.badge?.kind}
      title={titleOf(cell, part)}
      aria-pressed={selected}
      onClick={(e) => {
        e.stopPropagation();
        select({ slotId, part, takeId: take.id });
      }}
    >
      {pictured ? (
        <CardPicture owner={`storyboard:${take.id}:${uid}`} sourceKey={source.pictureKey} avgColor={source.avgColor} cssLongEdge={Math.max(w, THUMB_H)} zoomAware={false} repair={source.repair} priority={PRIORITY.visible} />
      ) : take.status === "arrived" ? (
        "no file"
      ) : (
        take.status
      )}
    </button>
  );
});
