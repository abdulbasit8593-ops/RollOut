/**
 * The trim range (FP1-2, spec 2.2): two handles over the clip's length, the
 * playable window between them, the playhead, and click-to-seek. Pure
 * pointer math on one track; the I19 contract as SliderRow: `onInput` while
 * a handle moves, `onCommit` on release (or key release). No waveform here —
 * the Library editor's peaks are keyed by library item; FP1-6 may bring them.
 */
import { useRef } from "react";
import { MIN_TRIM_SPAN } from "../media/editSchema";

export interface RangeDualProps {
  duration: number;
  inSec: number;
  outSec: number;
  playhead?: number;
  onInput: (t: { inSec: number; outSec: number }) => void;
  onCommit: () => void;
  onScrub?: (t: number) => void;
}

const NUDGE = 0.05;
const BIG_NUDGE = 1;

export function RangeDual(p: RangeDualProps) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<null | "in" | "out">(null);
  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / p.duration) * 100))}%`;
  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(p.duration, Math.max(0, ((clientX - r.left) / Math.max(1, r.width)) * p.duration));
  };
  const move = (which: "in" | "out", t: number) => {
    if (which === "in") p.onInput({ inSec: Math.min(t, p.outSec - MIN_TRIM_SPAN), outSec: p.outSec });
    else p.onInput({ inSec: p.inSec, outSec: Math.max(t, p.inSec + MIN_TRIM_SPAN) });
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (p.duration <= 0) return;
    const thumb = (e.target as HTMLElement).closest<HTMLElement>(".rd-thumb");
    if (thumb) {
      drag.current = thumb.dataset.which as "in" | "out";
      ref.current!.setPointerCapture(e.pointerId);
      e.preventDefault();
    } else {
      p.onScrub?.(timeAt(e.clientX));
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current) move(drag.current, timeAt(e.clientX));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    ref.current!.releasePointerCapture(e.pointerId);
    p.onCommit();
  };
  const onThumbKey = (which: "in" | "out") => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const dir = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = which === "in" ? p.inSec : p.outSec;
    move(which, Math.min(p.duration, Math.max(0, cur + dir * (e.shiftKey ? BIG_NUDGE : NUDGE))));
  };
  const onThumbKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (["ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown"].includes(e.key)) {
      e.stopPropagation();
      p.onCommit();
    }
  };
  return (
    <div ref={ref} className="range-dual" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} title="Drag the handles to set In / Out · click to seek">
      <div className="rd-shade" style={{ left: 0, width: pct(p.inSec) }} />
      <div className="rd-shade" style={{ left: pct(p.outSec), right: 0 }} />
      <div className="rd-fill" style={{ left: pct(p.inSec), width: pct(Math.max(0, p.outSec - p.inSec)) }} />
      {p.playhead !== undefined && <div className="rd-playhead" style={{ left: pct(p.playhead) }} />}
      <button className="rd-thumb in" data-which="in" style={{ left: pct(p.inSec) }} role="slider" aria-label="In point" aria-valuemin={0} aria-valuemax={p.duration} aria-valuenow={p.inSec} onKeyDown={onThumbKey("in")} onKeyUp={onThumbKeyUp} />
      <button className="rd-thumb out" data-which="out" style={{ left: pct(p.outSec) }} role="slider" aria-label="Out point" aria-valuemin={0} aria-valuemax={p.duration} aria-valuenow={p.outSec} onKeyDown={onThumbKey("out")} onKeyUp={onThumbKeyUp} />
    </div>
  );
}
