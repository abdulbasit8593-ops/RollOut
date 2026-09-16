/**
 * The ONE slider row (pack §4): a label, a track (a per-parameter gradient
 * when the schema gives one, tick marks at the snap points), the thumb, and
 * an EDITABLE readout — click the value to type an exact one. Nothing else:
 * no separate number box, no preset buttons (the smoke found the extra
 * inputs stole the keyboard; the snaps do the presets' job). The thumb is
 * magnetic near the snap points; the readout takes any value in range.
 * Double-click the label resets, arrow keys step, Shift+arrows step big.
 *
 * The I19 contract: `onInput` while the value moves (the owner shows it
 * live, no snapshot), `onCommit` once when the gesture ends — pointer up,
 * a key released, the readout entered/blurred — and the owner dispatches the
 * command. After a pointer commit the slider BLURS so Ctrl+Z goes back to
 * the canvas (a focused range input used to swallow it).
 */
import { useEffect, useRef, useState } from "react";
import { TRACK_MAX, decimalsOf, fromTrack, roundTo, snapTrack, toTrack, type SliderScale } from "./sliderMath";

export interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** the Shift+arrow step (default 10 × step) */
  bigStep?: number;
  defaultValue: number;
  /** "log" spaces a ratio range evenly (speed: 0.5 / 1 / 2 / 4 sit at even distances) */
  scale?: SliderScale;
  /** magnetic points (the old presets); ticks are drawn under the track */
  snapPoints?: readonly number[];
  /** how close (in track units, 0…1000) the thumb must come to snap; default 12 */
  snapWithin?: number;
  /** how the value reads in the readout */
  format?: (v: number) => string;
  /** how typed text becomes a number (default: strip everything but digits, sign and dot) */
  parse?: (text: string) => number;
  /** a CSS gradient for the track, from the schema's ui.gradient */
  gradient?: string;
  onInput: (v: number) => void;
  onCommit: (v: number) => void;
  /** 2026-09-17: a right-click on the row (the per-property copy / paste menus) */
  onContextMenu?: (e: React.MouseEvent) => void;
}

const ARROWS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };
const defaultParse = (text: string) => Number(text.replace(/[^0-9.+-]/g, ""));
/** a readout shown as a percentage takes its typed value as one too: "150" or "150%" → 1.5 (2026-09-17: typing into a % readout used to land on the max) */
export const parsePercent = (text: string) => defaultParse(text) / 100;

export function SliderRow(p: SliderRowProps) {
  const step = p.step ?? 1;
  const big = p.bigStep ?? step * 10;
  const range = { min: p.min, max: p.max, scale: p.scale ?? "linear" };
  const clamp = (v: number) => Number(Math.min(p.max, Math.max(p.min, v)).toFixed(decimalsOf(step)));
  const fmt = p.format ?? ((v: number) => String(clamp(v)));
  const parse = p.parse ?? defaultParse;
  const snaps = (p.snapPoints ?? []).map((s) => toTrack(s, range));
  const within = p.snapWithin ?? 12;
  const valueFromTrack = (track: number) => clamp(roundTo(fromTrack(snapTrack(track, snaps, within), range), step));

  const [draft, setDraft] = useState<string | null>(null);
  const editRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (draft !== null) editRef.current?.select();
  }, [draft !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitDraft = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft.trim() === "") return; // an emptied box is a cancel, not "0" (Number("") is 0 — review N8)
    const n = parse(draft);
    if (Number.isFinite(n)) p.onCommit(clamp(n));
  };

  return (
    <div className="slider-row" onContextMenu={p.onContextMenu}>
      <div className="slider-head">
        <span className="slider-label" title="Double-click to reset" onDoubleClick={() => p.onCommit(p.defaultValue)}>
          {p.label}
        </span>
        {draft === null ? (
          <button className="slider-value" title="Click to type an exact value" onClick={() => setDraft(fmt(p.value))}>
            {fmt(p.value)}
          </button>
        ) : (
          <input
            ref={editRef}
            className="slider-value-edit"
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitDraft();
              else if (e.key === "Escape") setDraft(null);
            }}
            aria-label={`${p.label} value`}
          />
        )}
      </div>
      <div className="slider-track-wrap">
        <input
          className="slider-track"
          type="range"
          min={0}
          max={TRACK_MAX}
          step={1}
          value={toTrack(p.value, range)}
          style={p.gradient ? { background: p.gradient } : undefined}
          onChange={(e) => p.onInput(valueFromTrack(Number(e.target.value)))}
          onPointerUp={(e) => {
            p.onCommit(valueFromTrack(Number(e.currentTarget.value)));
            e.currentTarget.blur(); // the keyboard goes back to the canvas — Ctrl+Z must work right after a drag
          }}
          onKeyDown={(e) => {
            const dir = ARROWS[e.key];
            if (!dir) return;
            e.preventDefault();
            e.stopPropagation();
            p.onInput(clamp(roundTo(p.value + dir * (e.shiftKey ? big : step), step)));
          }}
          onKeyUp={(e) => {
            if (ARROWS[e.key]) {
              e.stopPropagation();
              // the DOM value, stepped and clamped — WITHOUT the magnetic snap: a keyboard step to ±1 or ±2 must
              // settle there, not be pulled back to the snap point 12 track units away (review N4)
              p.onCommit(clamp(roundTo(fromTrack(Number(e.currentTarget.value), range), step)));
            }
          }}
          aria-label={p.label}
          aria-valuemin={p.min}
          aria-valuemax={p.max}
          aria-valuenow={p.value}
          aria-valuetext={fmt(p.value)}
        />
        {snaps.length > 0 && (
          <div className="slider-ticks" aria-hidden>
            {snaps.map((t, i) => (
              <i key={i} style={{ left: `calc(7px + (100% - 14px) * ${t / TRACK_MAX})` }} title={fmt(p.snapPoints![i])} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
