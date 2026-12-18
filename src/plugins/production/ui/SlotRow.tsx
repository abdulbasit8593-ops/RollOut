/**
 * One slot of the plan as a large, card-styled row of the Storyboard
 * (FR-PLN-05), placed by the windowed list:
 *
 *   [ Scene info: ID · status · dialogue · notes · tags ]  │  [ Large 372 px take previews by part ]
 *
 * "Built from" references live in the right inspector sidebar; the old Checks
 * column is removed so each take gets maximum visual clarity. Draws strictly
 * within ROW_TEMPLATE caps so large plans stay light (NFR-PERF-03).
 */
import { memo, type CSSProperties } from "react";
import { defaultSelection, partWindow, ROW_TEMPLATE, spanText, STATE_COLOR, STATE_LABEL, type PartRow, type Selection, type SlotRow } from "./derive";
import { select } from "./storyboardStore";
import { TakeThumb } from "./TakeThumb";

function PartStrip({ row, part, selection, aspect }: { row: SlotRow; part: PartRow; selection: Selection | null; aspect: number }) {
  const w = partWindow(part, row.id, selection);
  const paged = part.takes.length > ROW_TEMPLATE.maxThumbs;
  const goTo = (i: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    const cell = part.takes[i];
    if (cell) select({ slotId: row.id, part: part.part, takeId: cell.take.id });
  };
  return (
    <div className="sb-part" data-state={part.state} style={{ "--part-color": STATE_COLOR[part.state] } as CSSProperties}>
      <div className="sb-part-head" title={`${part.label}: ${STATE_LABEL[part.state]}${part.inPlaybook ? "" : " (kept files, not reviewed)"}`}>
        <i className="sb-part-dot" />
        <span className="sb-part-name">{part.label}</span>
        <span className="sb-part-cnt">{part.takes.length}</span>
      </div>
      <div className="sb-part-strip">
        {part.takes.length === 0 ? <div className="sb-part-empty">No takes yet</div> : null}
        {paged ? (
          <button type="button" className="sb-page" title="Older takes" disabled={w.start === 0} onClick={goTo(w.start - 1)}>
            ‹
          </button>
        ) : null}
        {part.takes.slice(w.start, w.end).map((cell) => (
          <TakeThumb key={cell.take.id} cell={cell} slotId={row.id} part={part.part} selected={selection?.takeId === cell.take.id} aspect={aspect} />
        ))}
        {paged ? (
          <button type="button" className="sb-page" title={`Newer takes (${w.start + 1}–${w.end} of ${part.takes.length})`} disabled={w.end >= part.takes.length} onClick={goTo(w.end)}>
            ›
          </button>
        ) : null}
      </div>
    </div>
  );
}

export interface SlotRowProps {
  row: SlotRow;
  /** the row's top in the windowed list */
  top: number;
  /** the selection when it is in THIS row, else null (rows elsewhere do not re-render on a move) */
  selection: Selection | null;
  /** the plan's format as width / height (a take of unknown shape takes it) */
  aspect: number;
}

export const SlotRowView = memo(function SlotRowView({ row, top, selection, aspect }: SlotRowProps) {
  const T = ROW_TEMPLATE;
  const span = spanText(row.start, row.seconds);
  const statusStyle = { "--st-color": STATE_COLOR[row.state] } as CSSProperties;

  return (
    <div
      className={`sb-row${selection ? " is-selected" : ""}`}
      data-state={row.state}
      style={{ top, height: row.height }}
      onClick={() => {
        if (!selection) select(defaultSelection(row));
      }}
    >
      <div className="sb-card">
        <div className="sb-info">
          <div className="sb-info-head">
            <span className="sb-id">{row.id}</span>
            <span className="sb-status" style={statusStyle}>
              <i className="sb-status-dot" />
              {STATE_LABEL[row.state]}
            </span>
          </div>
          {span ? <div className="sb-time">{span}</div> : null}
          {row.words ? (
            <p className="sb-words" title={row.words}>
              {row.words}
            </p>
          ) : null}
          {row.idea ? (
            <p className="sb-idea" title={row.idea}>
              {row.idea}
            </p>
          ) : null}
          {row.why ? (
            <p className="sb-why" title={row.why}>
              {row.why}
            </p>
          ) : null}
          <div className="sb-tags">
            <span className="sb-tag">{row.kindLabel}</span>
            {row.motion ? <span className="sb-tag">{row.motion}</span> : null}
            {row.product ? <span className="sb-tag">Product</span> : null}
            {row.refs.length > 0 ? <span className="sb-tag">{`${row.refs.length} ${row.refs.length === 1 ? "ref" : "refs"}`}</span> : null}
          </div>
        </div>
        <div className="sb-takes">
          <div className="sb-parts">
            {row.parts.slice(0, T.maxParts).map((p) => (
              <PartStrip key={p.part} row={row} part={p} selection={selection} aspect={aspect} />
            ))}
            {row.parts.length > T.maxParts ? <div className="sb-more">{`+${row.parts.length - T.maxParts} more`}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
});
