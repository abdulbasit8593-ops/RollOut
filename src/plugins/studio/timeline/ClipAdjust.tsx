/**
 * The clip's colour grade in the Properties pane (2026-09-17): the same
 * AdjustSchema the canvas's Adjust panel edits — the Basic groups (Color ·
 * Lightness · Effects) from PARAMS and the HSL ranges from HSL_PARAMS, so a
 * range typed here would be a bug — committed as `studio.setClip { adjust }`
 * patches (one undo step each). The compositor bakes the grade into a LUT
 * through the app's one WebGL renderer (draw.ts), so the preview IS the
 * export. Right-click a row for the per-property copy menu.
 */
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { run } from "../../../commands/ui";
import { SliderRow } from "../../../inspector/SliderRow";
import { HSL_PARAMS, PARAMS, RANGE_HUES, RANGE_NAMES, adjustOf, isDefaultAdjust, paramsOf, type AdjustPatch, type HslKey, type ParamGroup, type RangeName } from "../../../media/grade/schema";
import { groupTouched, hslPatch, patchAt, rangeTouched } from "../../../inspector/grade/gradeEdit";
import type { Clip } from "./model";

const GROUPS: { id: ParamGroup; label: string }[] = [
  { id: "color", label: "Color" },
  { id: "lightness", label: "Lightness" },
  { id: "effects", label: "Effects" },
];
const whole = (v: number) => String(Math.round(v));

/** a patch that puts every value of a group back to its default */
export function resetGroupPatch(group: ParamGroup): AdjustPatch {
  return { [group]: Object.fromEntries(PARAMS.filter((p) => p.group === group).map((p) => [p.key, p.def])) } as AdjustPatch;
}

export function ClipAdjust({ clip, onMenu }: { clip: Clip; onMenu: (label: string, patch: AdjustPatch, e: React.MouseEvent) => void }) {
  const grade = adjustOf(clip.adjust);
  const [range, setRange] = useState<RangeName>("red");
  const set = (adjust: AdjustPatch) => void run("studio.setClip", { clipId: clip.id, patch: { adjust } });
  const cur = grade.hsl.ranges[range];
  return (
    <div className={`clip-adjust${grade.enabled ? "" : " bypassed"}`}>
      <div className="adjust-head">
        <label className="adjust-enable" title="Off keeps every value and applies none of them">
          <input type="checkbox" checked={grade.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Adjust
        </label>
        <span className="grow" />
        <button className="icon-btn" title="Reset the whole grade" disabled={isDefaultAdjust(grade)} onClick={() => void run("studio.setClip", { clipId: clip.id, patch: { adjust: null } })}>
          <RotateCcw size={12} />
        </button>
      </div>
      {GROUPS.map((g) => (
        <div className="adjust-group" key={g.id}>
          <div className="adjust-group-head">
            <span>{g.label}</span>
            <span className="grow" />
            <button className="icon-btn" title={`Reset ${g.label.toLowerCase()}`} disabled={!groupTouched(grade, g.id)} onClick={() => set(resetGroupPatch(g.id))}>
              <RotateCcw size={12} />
            </button>
          </div>
          {paramsOf(g.id).map((m) => (
            <SliderRow
              key={m.path}
              label={m.label}
              value={(grade[g.id] as Record<string, number>)[m.key] ?? m.def}
              min={m.min}
              max={m.max}
              step={1}
              bigStep={10}
              defaultValue={m.def}
              snapPoints={m.bipolar ? [m.def] : undefined}
              gradient={m.gradient}
              format={whole}
              onInput={() => {}}
              onCommit={(v) => set(patchAt(m.path, v))}
              onContextMenu={(e) => onMenu(`Grade › ${m.label}`, patchAt(m.path, (grade[g.id] as Record<string, number>)[m.key] ?? m.def), e)}
            />
          ))}
        </div>
      ))}
      <div className="adjust-group">
        <div className="adjust-group-head">
          <label className="adjust-enable" title="Off keeps every value and applies none of them">
            <input type="checkbox" checked={grade.hsl.enabled} onChange={(e) => set({ hsl: { enabled: e.target.checked } })} /> HSL
          </label>
          <span className="grow" />
          <button className="icon-btn" title="Reset every range" disabled={!RANGE_NAMES.some((n) => rangeTouched(grade, n))} onClick={() => set({ hsl: { ranges: Object.fromEntries(RANGE_NAMES.map((n) => [n, { hue: 0, saturation: 0, brightness: 0 }])) } } as AdjustPatch)}>
            <RotateCcw size={12} />
          </button>
        </div>
        <div className="hsl-ranges" role="radiogroup" aria-label="Colour range">
          {RANGE_NAMES.map((n) => (
            <button key={n} role="radio" aria-checked={n === range} className={`hsl-range${n === range ? " on" : ""}${rangeTouched(grade, n) ? " touched" : ""}`} style={{ background: `hsl(${RANGE_HUES[n]} 85% 55%)` }} title={n} onClick={() => setRange(n)} />
          ))}
        </div>
        {HSL_PARAMS.map((p) => (
          <SliderRow
            key={`${range}.${p.key}`}
            label={p.label}
            value={cur[p.key]}
            min={p.min}
            max={p.max}
            step={1}
            bigStep={10}
            defaultValue={p.def}
            snapPoints={[p.def]}
            gradient={p.gradient}
            format={whole}
            onInput={() => {}}
            onCommit={(v) => set(hslPatch(range, p.key as HslKey, v))}
            onContextMenu={(e) => onMenu(`Grade › ${range} ${p.label}`, hslPatch(range, p.key as HslKey, cur[p.key]), e)}
          />
        ))}
      </div>
    </div>
  );
}
