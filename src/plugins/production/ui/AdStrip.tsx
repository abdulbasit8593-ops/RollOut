/**
 * The ad timeline overview (FR-PLN-06): a lane per hook and one Body lane, a
 * bar per timed slot as wide as its seconds, coloured by its state token. Each
 * track renders as one CSS gradient element so large plans stay fast.
 */
import { memo, useState, type CSSProperties } from "react";
import { barAt, laneGradient, PART_STATES, secText, STATE_COLOR, STATE_LABEL, ticksOf, type Strip, type StripBar } from "./derive";

const pctOf = (t: number, end: number): string => `${end > 0 ? Math.min(100, Math.max(0, (t / end) * 100)) : 0}%`;

function timeAt(e: React.MouseEvent<HTMLElement>, end: number): number {
  const box = e.currentTarget.getBoundingClientRect();
  return box.width > 0 ? ((e.clientX - box.left) / box.width) * end : 0;
}

function Track({ bars, end, label, onPick }: { bars: StripBar[]; end: number; label: string; onPick: (slotId: string) => void }) {
  return (
    <div
      className="sb-track"
      style={{ backgroundImage: laneGradient(bars, end) }}
      onClick={(e) => {
        const bar = barAt(bars, timeAt(e, end));
        if (bar) onPick(bar.slotId);
      }}
      onMouseMove={(e) => {
        const bar = barAt(bars, timeAt(e, end));
        const text = bar ? `${bar.slotId} · ${secText(bar.start)} – ${secText(bar.start + bar.seconds)} · ${STATE_LABEL[bar.state]}` : label;
        if (e.currentTarget.title !== text) e.currentTarget.title = text;
      }}
    />
  );
}

export const AdStrip = memo(function AdStrip({ strip, selectedSlotId, kindLabel, onPick }: { strip: Strip; selectedSlotId: string | null; kindLabel: (kindId: string) => string; onPick: (slotId: string) => void }) {
  const [open, setOpen] = useState(true);
  const end = strip.end;
  if (end <= 0) return null;

  return (
    <section className={`sb-strip${open ? "" : " is-collapsed"}`}>
      <div className="sb-strip-head">
        <button type="button" className="sb-strip-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span>{open ? "▾" : "▸"}</span>
          <span className="sb-strip-title">Ad timeline</span>
        </button>
        {open ? (
          <div className="sb-ticks">
            {ticksOf(end).map((t) => (
              <span key={t} style={{ left: pctOf(t, end) }}>{`${t}s`}</span>
            ))}
          </div>
        ) : (
          <span className="sb-none">{`${strip.lanes.length} lanes · ${end.toFixed(1)}s`}</span>
        )}
      </div>
      {open ? (
        <>
          <div className="sb-lanes">
            {strip.lanes.map((lane) => {
              const mark = selectedSlotId ? lane.bars.find((b) => b.slotId === selectedSlotId) : undefined;
              return (
                <div key={lane.id} className="sb-lane">
                  <span className="sb-lane-label" title={lane.label}>
                    {lane.label}
                  </span>
                  <div className="sb-lane-tracks">
                    {lane.tracks.length === 0 ? <div className="sb-track is-empty" title="no timed slots in this section" /> : null}
                    {lane.tracks.map((track) => (
                      <Track key={track} bars={lane.bars.filter((b) => b.track === track)} end={end} label={`${lane.label} · ${kindLabel(track)}`} onPick={onPick} />
                    ))}
                    {mark ? <i className="sb-strip-mark" style={{ left: pctOf(mark.start, end), width: pctOf(mark.seconds, end) }} /> : null}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="sb-legend">
            {PART_STATES.map((s) => (
              <span key={s} className="sb-key" style={{ "--sw": STATE_COLOR[s] } as CSSProperties}>
                {STATE_LABEL[s]}
              </span>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
});
