/**
 * The trim range (FP1-2, spec 2.2): two handles over the clip's length, the
 * playable window between them, the playhead, click-to-seek — and, since the
 * first smoke, ZOOM and SCROLL for precise cuts plus an optional WAVEFORM
 * (the owner decodes the peaks on demand and hands them in). The strip is
 * `zoom × 100%` wide inside a horizontally scrolling box: Ctrl+wheel zooms
 * around the cursor, a plain wheel pans when zoomed, the playhead is kept in
 * view while it moves. Pure pointer math on the strip; the I19 contract as
 * SliderRow: `onInput` while a handle moves, `onCommit` on release.
 *
 * The playhead is a CLOCK (the media standard R4): the marker and the
 * follow-scroll are written straight to the DOM on every publish of the
 * clock while it names this clip (`useClockDom`) — the range never
 * re-renders per frame.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ReadClock } from "../kernel/media/playClock";
import { useClockDom } from "../media/useClock";
import { MIN_TRIM_SPAN } from "../media/editSchema";
import { cssToken } from "../theme/cssToken";
import { useThemeVersion } from "../theme/useThemeVersion";
import { followScrollLeft, zoomScrollLeft } from "./sliderMath";

export interface RangeDualProps {
  duration: number;
  inSec: number;
  outSec: number;
  /** the playhead: a clock and the source id whose time it shows (the marker hides while the clock names another) */
  playhead?: { clock: ReadClock; sourceId: string };
  /** waveform peaks (0…1 per bucket) — null/empty draws none */
  peaks?: Float32Array | null;
  /** 1 = the whole clip fits; up to MAX_ZOOM */
  zoom: number;
  onZoomChange?: (zoom: number) => void;
  /** keep the playhead in view while it moves (off while a handle is dragged) */
  follow?: boolean;
  onInput: (t: { inSec: number; outSec: number }) => void;
  onCommit: () => void;
  onScrub?: (t: number) => void;
}

/** no playhead: a clock that never publishes */
const NO_FRAME = { t: 0, playing: false, rate: 1, sourceId: null, seq: 0 } as const;
const NO_CLOCK: ReadClock = { get: () => NO_FRAME, subscribe: () => () => {}, subscribeEvery: () => () => {}, on: () => () => {} };

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 20;
export const ZOOM_STEP = 1.5;
const NUDGE = 0.05;
const BIG_NUDGE = 1;
const WAVE_H = 56;
const BARE_H = 34;

export function RangeDual(p: RangeDualProps) {
  const themeVersion = useThemeVersion(); // the waveform reads theme tokens — repaint when a theme is applied
  const scrollRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<null | "in" | "out">(null);
  const pendingScroll = useRef<number | null>(null);
  const hasWave = !!p.peaks && p.peaks.length > 0;
  const height = hasWave ? WAVE_H : BARE_H;

  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / p.duration) * 100))}%`;
  const timeAt = (clientX: number) => {
    const r = stripRef.current!.getBoundingClientRect();
    return Math.min(p.duration, Math.max(0, ((clientX - r.left) / Math.max(1, r.width)) * p.duration));
  };
  const move = (which: "in" | "out", t: number) => {
    if (which === "in") p.onInput({ inSec: Math.min(t, p.outSec - MIN_TRIM_SPAN), outSec: p.outSec });
    else p.onInput({ inSec: p.inSec, outSec: Math.max(t, p.inSec + MIN_TRIM_SPAN) });
  };

  // ---- the waveform ----
  useEffect(() => {
    const canvas = canvasRef.current;
    const strip = stripRef.current;
    if (!canvas || !strip || !hasWave || p.duration <= 0) return;
    const peaks = p.peaks!;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(strip.clientWidth));
    if (canvas.width !== w * dpr || canvas.height !== height * dpr) {
      canvas.width = w * dpr;
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const inX = (p.inSec / p.duration) * w;
    const outX = (p.outSec / p.duration) * w;
    const mid = height / 2;
    const bright = cssToken("--wave");
    const dim = cssToken("--wave-dim");
    for (let x = 0; x < w; x += 2) {
      const v = peaks[Math.min(peaks.length - 1, Math.floor((x / w) * peaks.length))] ?? 0;
      const bar = Math.max(1.5, v * (height * 0.42));
      ctx.fillStyle = x >= inX && x <= outX ? bright : dim;
      ctx.fillRect(x, mid - bar, 1.4, bar * 2);
    }
  }, [p.peaks, hasWave, p.zoom, p.inSec, p.outSec, p.duration, height, themeVersion]);

  // ---- wheel: Ctrl = zoom around the cursor, plain = pan when zoomed (needs a non-passive listener) ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (p.duration <= 0) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, e.deltaY < 0 ? p.zoom * ZOOM_STEP : p.zoom / ZOOM_STEP));
        if (next === p.zoom) return;
        const cursorX = e.clientX - el.getBoundingClientRect().left;
        pendingScroll.current = zoomScrollLeft(el.scrollLeft, el.clientWidth, cursorX, p.zoom, next);
        p.onZoomChange?.(next);
      } else if (p.zoom > 1) {
        e.preventDefault();
        el.scrollLeft += e.deltaX || e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [p.zoom, p.duration, p.onZoomChange]);

  // apply the scroll a zoom asked for, once the strip has its new width
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && pendingScroll.current !== null) {
      el.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [p.zoom]);

  // the playhead marker and keeping it in view: written per clock publish, no React render
  const markerRef = useRef<HTMLDivElement>(null);
  const liveProps = useRef(p);
  liveProps.current = p;
  useClockDom(
    p.playhead?.clock ?? NO_CLOCK,
    markerRef,
    (marker, f) => {
      const q = liveProps.current;
      const mine = !!q.playhead && f.sourceId === q.playhead.sourceId && q.duration > 0;
      marker.style.display = mine ? "" : "none";
      if (!mine) return;
      marker.style.left = `${Math.min(100, Math.max(0, (f.t / q.duration) * 100))}%`;
      const el = scrollRef.current;
      const strip = stripRef.current;
      if (!el || !strip || !q.follow || drag.current || q.zoom <= 1) return;
      const next = followScrollLeft(el.scrollLeft, el.clientWidth, (f.t / q.duration) * strip.clientWidth);
      if (next !== el.scrollLeft) el.scrollLeft = next;
    },
    [p.playhead?.sourceId, p.duration, p.zoom],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (p.duration <= 0) return;
    const thumb = (e.target as HTMLElement).closest<HTMLElement>(".rd-thumb");
    if (thumb) {
      drag.current = thumb.dataset.which as "in" | "out";
      stripRef.current!.setPointerCapture(e.pointerId);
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
    stripRef.current!.releasePointerCapture(e.pointerId);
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
    <div ref={scrollRef} className={`range-dual${p.zoom > 1 ? " zoomed" : ""}`} title="Drag the handles to set In / Out · click to seek · Ctrl+wheel zooms · wheel pans">
      <div
        ref={stripRef}
        className={`rd-strip${hasWave ? " with-wave" : ""}`}
        style={{ width: `${p.zoom * 100}%`, height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {hasWave && <canvas ref={canvasRef} className="rd-wave" style={{ height }} />}
        <div className="rd-shade" style={{ left: 0, width: pct(p.inSec) }} />
        <div className="rd-shade" style={{ left: pct(p.outSec), right: 0 }} />
        <div className="rd-fill" style={{ left: pct(p.inSec), width: pct(Math.max(0, p.outSec - p.inSec)) }} />
        {p.playhead !== undefined && <div className="rd-playhead" ref={markerRef} style={{ display: "none" }} />}
        <button className="rd-thumb in" data-which="in" style={{ left: pct(p.inSec) }} role="slider" aria-label="In point" aria-valuemin={0} aria-valuemax={p.duration} aria-valuenow={p.inSec} onKeyDown={onThumbKey("in")} onKeyUp={onThumbKeyUp} />
        <button className="rd-thumb out" data-which="out" style={{ left: pct(p.outSec) }} role="slider" aria-label="Out point" aria-valuemin={0} aria-valuemax={p.duration} aria-valuenow={p.outSec} onKeyDown={onThumbKey("out")} onKeyUp={onThumbKeyUp} />
      </div>
    </div>
  );
}
