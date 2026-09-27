/**
 * Edit / Adjust / HSL (FP1-3, ref-04): the section's own bypass checkbox
 * (`adjust.setEnabled hsl`), a reset (`adjust.reset hsl`), the eyedropper,
 * eight range circles (the hue each range is centred on, a dot when the
 * range carries a value) and three sliders for the chosen range — from the
 * schema's HSL_PARAMS. The eyedropper arms a one-shot capture-phase click
 * on the document: a click on the Inspector's preview samples the pixel
 * (2D readback), picks the nearest range and disarms; a click anywhere else
 * or Escape just disarms (a NON-blocking modal of the key router: it takes
 * Escape and lets every other key through).
 */
import { useEffect, useState } from "react";
import { Pipette, RotateCcw } from "lucide-react";
import { run } from "../../commands/ui";
import { SliderRow } from "../SliderRow";
import { useLiveEdit } from "../liveEdit";
import { HSL_PARAMS, RANGE_HUES, RANGE_NAMES, type HslKey, type RangeName } from "../../media/grade/schema";
import { hueOf, nearestRange, samplePixel } from "./eyedropper";
import { hslPatch, rangeTouched, withPatch } from "./gradeEdit";
import { useGrade } from "./useGrade";
import { gradeParamMenu } from "./paramMenu";
import { useModal } from "../../shortcuts/useSurface";
import type { Binding } from "../../kernel/registry/surfaces";

const whole = (v: number) => String(Math.round(v));
const PICKING_CLASS = "grade-picking";

export function HslTab({ nodeId }: { nodeId: string }) {
  const grade = useGrade(nodeId);
  const [range, setRange] = useState<RangeName>("red");
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const disarm: Binding = { id: "eyedropper.disarm", label: "Cancel the eyedropper", match: { combo: "Escape" }, repeat: "ignore", inEditable: true, run: () => ({ local: "disarm the eyedropper", run: () => setPicking(false) }) };
  useModal(picking ? { id: "inspector.eyedropper", block: false, bindings: [disarm] } : null);

  useEffect(() => {
    if (!picking) return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-eyedropper]")) return; // the button's own click toggles it off (review N7)
      const box = target?.closest?.(".inspector .media-view") as HTMLElement | null;
      const el = box?.querySelector("video, img") as HTMLVideoElement | HTMLImageElement | null;
      setPicking(false);
      if (!el) return; // clicked elsewhere: just disarm
      e.preventDefault();
      e.stopPropagation(); // the preview's own click (play / pause) must not fire
      const px = samplePixel(el, e.clientX, e.clientY);
      if (!px) {
        setNote("Could not read that pixel — click inside the picture.");
        return;
      }
      const { h, s } = hueOf(px[0], px[1], px[2]);
      const picked = nearestRange(h, s);
      if (!picked) setNote("That spot is gray — click a coloured area.");
      else {
        setRange(picked);
        setNote(null);
      }
    };
    document.addEventListener("click", onClick, true);
    document.body.classList.add(PICKING_CLASS);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.body.classList.remove(PICKING_CLASS);
    };
  }, [picking]);

  const cur = grade.hsl.ranges[range];
  const onInput = (key: HslKey, v: number) => useLiveEdit.getState().setLive(nodeId, { adjust: withPatch(grade, hslPatch(range, key, v)) });
  const onCommit = (key: HslKey, v: number) => void run("adjust.set", { nodeId, patch: hslPatch(range, key, v) });
  const anyTouched = RANGE_NAMES.some((n) => rangeTouched(grade, n));

  return (
    <div className={`hsl-tab${grade.hsl.enabled ? "" : " bypassed"}`}>
      <div className="adjust-group-head">
        <label className="adjust-enable" title="Off keeps every value and applies none of them">
          <input type="checkbox" checked={grade.hsl.enabled} onChange={(e) => void run("adjust.setEnabled", { nodeId, section: "hsl", enabled: e.target.checked })} /> HSL
        </label>
        <span className="grow" />
        <button data-eyedropper className={`icon-btn${picking ? " on" : ""}`} title="Eyedropper — click a colour in the preview to pick its range (Esc cancels)" aria-pressed={picking} onClick={() => setPicking((p) => !p)}>
          <Pipette size={12} />
        </button>
        <button className="icon-btn" title="Reset every range" disabled={!anyTouched} onClick={() => void run("adjust.reset", { nodeId, group: "hsl" })}>
          <RotateCcw size={12} />
        </button>
      </div>
      <div className="hsl-ranges" role="radiogroup" aria-label="Colour range">
        {RANGE_NAMES.map((n) => (
          <button
            key={n}
            role="radio"
            aria-checked={n === range}
            className={`hsl-range${n === range ? " on" : ""}${rangeTouched(grade, n) ? " touched" : ""}`}
            style={{ background: `hsl(${RANGE_HUES[n]} 85% 55%)` }} // content: the hue the range is centred on
            title={n}
            onClick={() => setRange(n)}
          />
        ))}
      </div>
      {picking && <div className="lib-note">Click a colour in the preview above…</div>}
      {note && !picking && <div className="lib-note">{note}</div>}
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
          onInput={(v) => onInput(p.key, v)}
          onCommit={(v) => onCommit(p.key, v)}
          onContextMenu={(e) => gradeParamMenu(e, nodeId, `hsl.ranges.${range}.${p.key}`, `${range} ${p.label}`)}
        />
      ))}
    </div>
  );
}
