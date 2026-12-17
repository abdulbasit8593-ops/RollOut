/**
 * One slot of the plan as one row of the Storyboard (FR-PLN-05), at a FIXED
 * height the slot kind decides (196 px for a timed kind — b-roll, avatar
 * line — 150 px for a sheet or a kept file), placed by the windowed list:
 *
 *   B-041  0:12.4 – 0:14.9  "…the lamp warms the whole room…"          ●
 *   WHAT WE WANT       │ BUILT FROM            │ TAKES                 │ CHECKS
 *   Close on the lamp… │ 1. Desk lamp (product)│ Frame [t1][t2 ✓]      │ ✓ mediaShape
 *   Why: …             │ 2. Host (cast)        │ Video [t1 redo][t2]   │ ✗ noSpeech
 *   move · 4.0 s       │                       │                       │ – startFrame
 *
 * It draws from ROW_TEMPLATE (derive.ts) — at most four references, four
 * part lines and a window of four takes per part (‹ › page the rest, and the
 * window follows the selected take), six check chips — which is exactly what
 * `rowElementEstimate` counts, so a mounted row stays under its element budget
 * (NFR-PERF-03). A click selects the slot (its take that needs a person);
 * a thumbnail selects that take.
 */
import { memo } from "react";
import { CheckChips } from "./CheckChips";
import { defaultSelection, partWindow, ROW_TEMPLATE, spanText, STATE_COLOR, STATE_LABEL, type PartRow, type Selection, type SlotRow } from "./derive";
import { select } from "./storyboardStore";
import { TakeThumb } from "./TakeThumb";

function metaText(row: SlotRow): string {
  const out: string[] = [row.kindLabel];
  if (row.motion) out.push(row.motion);
  if (row.seconds !== undefined) out.push(`${row.seconds.toFixed(1)} s`);
  if (row.product) out.push("product on screen");
  return out.join(" · ");
}

function PartLine({ row, part, selection, aspect }: { row: SlotRow; part: PartRow; selection: Selection | null; aspect: number }) {
  const w = partWindow(part, row.id, selection);
  const paged = part.takes.length > ROW_TEMPLATE.maxThumbs;
  const goTo = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    const cell = part.takes[i];
    if (cell) select({ slotId: row.id, part: part.part, takeId: cell.take.id });
  };
  return (
    <div className="sb-part" data-state={part.state}>
      <span className="sb-part-name" title={`${part.label}: ${STATE_LABEL[part.state]}${part.inPlaybook ? "" : " (kept files, not reviewed)"}`}>
        {part.label}
      </span>
      {part.takes.length === 0 ? <span className="sb-none">nothing yet</span> : null}
      {paged ? (
        <button type="button" className="sb-page" title="Older takes" disabled={w.start === 0} onClick={goTo(w.start - 1)}>
          ‹
        </button>
      ) : null}
      {part.takes.slice(w.start, w.end).map((cell) => (
        <TakeThumb key={cell.take.id} cell={cell} slotId={row.id} part={part.part} selected={selection?.takeId === cell.take.id} aspect={aspect} />
      ))}
      {paged ? <span className="sb-page-n">{`${w.start + 1}–${w.end} of ${part.takes.length}`}</span> : null}
      {paged ? (
        <button type="button" className="sb-page" title="Newer takes" disabled={w.end >= part.takes.length} onClick={goTo(w.end)}>
          ›
        </button>
      ) : null}
    </div>
  );
}

export interface SlotRowProps {
  row: SlotRow;
  /** the row's top in the windowed list */
  top: number;
  /** the selection when it is in THIS row, else null (rows elsewhere do not re-render on a move) */
  selection: Selection | null;
  checksOn: boolean;
  checksNote: string;
  /** the plan's format as width / height (a take of unknown shape takes it) */
  aspect: number;
}

export const SlotRowView = memo(function SlotRowView({ row, top, selection, checksOn, checksNote, aspect }: SlotRowProps) {
  const T = ROW_TEMPLATE;
  const restRefs = row.refs.slice(T.maxRefs);
  return (
    <div
      className={`sb-row${selection ? " is-selected" : ""}`}
      data-state={row.state}
      style={{ top, height: row.height }}
      onClick={() => {
        if (!selection) select(defaultSelection(row));
      }}
    >
      <div className="sb-row-head">
        <b className="sb-id">{row.id}</b>
        <span className="sb-time">{spanText(row.start, row.seconds)}</span>
        <span className="sb-words" title={row.words}>
          {row.words ? `“${row.words}”` : ""}
        </span>
        <i className="sb-dot" style={{ background: STATE_COLOR[row.state] }} title={`${STATE_LABEL[row.state]}${row.flags ? ` · ${row.flags} check flag${row.flags === 1 ? "" : "s"}` : ""}`} />
      </div>
      <div className="sb-cols">
        <div className="sb-col sb-want">
          <div className="sb-h">What we want</div>
          <div className="sb-idea" title={row.idea}>
            {row.idea || "—"}
          </div>
          <div className="sb-why" title={row.why}>
            {row.why ? `Why: ${row.why}` : ""}
          </div>
          <div className="sb-meta">{metaText(row)}</div>
        </div>
        <div className="sb-col sb-refs">
          <div className="sb-h">Built from</div>
          {row.refs.length === 0 ? <div className="sb-none">no references</div> : null}
          {row.refs.slice(0, T.maxRefs).map((r, i) => (
            <div key={`${r.refId}:${i}`} className={`sb-ref${r.missing ? " is-missing" : ""}`} data-role={r.role} title={r.missing ? `${r.refId}: the plan has no such reference` : `${r.name} (${r.role})`}>
              {`${i + 1}. ${r.name}`}
            </div>
          ))}
          {restRefs.length > 0 ? (
            <div className="sb-more" title={restRefs.map((r) => `${r.name} (${r.role})`).join("\n")}>
              +{restRefs.length} more
            </div>
          ) : null}
        </div>
        <div className="sb-col sb-takes">
          <div className="sb-h">Takes</div>
          {row.parts.slice(0, T.maxParts).map((p) => (
            <PartLine key={p.part} row={row} part={p} selection={selection} aspect={aspect} />
          ))}
          {row.parts.length > T.maxParts ? <div className="sb-more">{`+${row.parts.length - T.maxParts} parts (→ walks them)`}</div> : null}
        </div>
        <CheckChips row={row} selection={selection} checksOn={checksOn} note={checksNote} />
      </div>
    </div>
  );
});
