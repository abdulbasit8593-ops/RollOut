/**
 * The ONE slider row (pack §4): label, a track (a per-parameter gradient
 * when the schema gives one), the thumb, a numeric box, double-click on the
 * label resets, arrow keys step, Shift+arrows step big. The I19 contract:
 * `onInput` fires while the value moves (the owner shows it live, no
 * snapshot), `onCommit` fires once when the gesture ends — pointer up, a key
 * released, the numeric box blurred or entered, a preset clicked — and the
 * owner dispatches the command. Speed uses it now; FP1-3's adjust
 * parameters reuse it with their gradients and bipolar ranges.
 */
import { useState } from "react";

export interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** the Shift+arrow step (default 10 × step) */
  bigStep?: number;
  defaultValue: number;
  /** how the value reads next to the label and on presets */
  format?: (v: number) => string;
  /** a CSS gradient for the track, from the schema's ui.gradient */
  gradient?: string;
  presets?: readonly number[];
  onInput: (v: number) => void;
  onCommit: (v: number) => void;
}

const ARROWS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

export function SliderRow(p: SliderRowProps) {
  const step = p.step ?? 1;
  const big = p.bigStep ?? step * 10;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const clamp = (v: number) => Number(Math.min(p.max, Math.max(p.min, v)).toFixed(decimals));
  const fmt = p.format ?? ((v: number) => String(clamp(v)));
  const [draft, setDraft] = useState<string | null>(null);
  const commitDraft = () => {
    if (draft === null) return;
    const n = Number(draft);
    setDraft(null);
    if (Number.isFinite(n)) p.onCommit(clamp(n));
  };
  return (
    <div className="slider-row">
      <div className="slider-head">
        <span className="slider-label" title="Double-click to reset" onDoubleClick={() => p.onCommit(p.defaultValue)}>
          {p.label}
        </span>
        <span className="slider-value">{fmt(p.value)}</span>
        <input
          className="slider-num meta-input"
          type="number"
          min={p.min}
          max={p.max}
          step={step}
          value={draft ?? String(clamp(p.value))}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              commitDraft();
              e.currentTarget.blur();
            } else if (e.key === "Escape") setDraft(null);
          }}
          aria-label={`${p.label} value`}
        />
      </div>
      <input
        className="slider-track"
        type="range"
        min={p.min}
        max={p.max}
        step={step}
        value={p.value}
        style={p.gradient ? { background: p.gradient } : undefined}
        onChange={(e) => p.onInput(clamp(Number(e.target.value)))}
        onPointerUp={(e) => p.onCommit(clamp(Number(e.currentTarget.value)))}
        onKeyDown={(e) => {
          const dir = ARROWS[e.key];
          if (!dir) return;
          e.preventDefault();
          e.stopPropagation();
          p.onInput(clamp(p.value + dir * (e.shiftKey ? big : step)));
        }}
        onKeyUp={(e) => {
          if (ARROWS[e.key]) {
            e.stopPropagation();
            p.onCommit(clamp(Number(e.currentTarget.value))); // the DOM's value, not last render's prop — key auto-repeat may outrun a render (review N11)
          }
        }}
        aria-label={p.label}
      />
      {p.presets && (
        <div className="slider-presets">
          {p.presets.map((v) => (
            <button key={v} className={`panel-btn mini${Math.abs(v - p.value) < 1e-9 ? " on" : ""}`} onClick={() => p.onCommit(v)}>
              {fmt(v)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
