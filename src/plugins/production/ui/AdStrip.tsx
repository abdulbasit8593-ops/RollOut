/**
 * The ad, to scale (FR-PLN-06): a lane per hook and one Body lane, a bar per
 * timed slot as wide as its seconds, coloured by its state.
 *
 *   THE AD, TO SCALE   0s      5s      10s      15s
 *   Hook 1  ▓▓▓▓░░▓▓▓
 *   Body    ▓▓▓▓▓▓░░░▓▓▓▓▓▓▓▓░░▓▓▓▓      ▓ approved ░ to review ▒ redo · nothing yet
 *
 * A lane holds one TRACK per timed slot kind (avatar lines, b-rolls), so a
 * b-roll over a line never hides it. Each track is ONE element whose
 * background is a gradient with a stop per bar (`laneGradient`) — a 400-slot
 * ad costs a handful of elements, not 400. A click finds the bar under the
 * pointer (`barAt`) and selects its slot; the hover text is written straight
 * to the track's `title` (no React render per mouse move). The selected slot
 * wears one marker.
 */
import { memo, type CSSProperties } from "react";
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
  const end = strip.end;
  if (end <= 0) {
    return (
      <section className="sb-strip">
        <div className="sb-strip-head">
          <span className="sb-strip-title">The ad, to scale</span>
          <span className="sb-none">no timed slots yet — the plan has no b-rolls or avatar lines</span>
        </div>
      </section>
    );
  }
  return (
    <section className="sb-strip">
      <div className="sb-strip-head">
        <span className="sb-strip-title">The ad, to scale</span>
        <div className="sb-ticks">
          {ticksOf(end).map((t) => (
            <span key={t} style={{ left: pctOf(t, end) }}>{`${t}s`}</span>
          ))}
        </div>
      </div>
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
      <div className="sb-legend">
        {PART_STATES.map((s) => (
          <span key={s} className="sb-key" style={{ "--sw": STATE_COLOR[s] } as CSSProperties}>
            {STATE_LABEL[s]}
          </span>
        ))}
      </div>
    </section>
  );
});
