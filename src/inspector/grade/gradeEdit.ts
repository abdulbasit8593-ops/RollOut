/**
 * The Basic / HSL tabs' pure helpers (FP1-3): a slider knows its schema path
 * ("color.temp") or its range + key; these turn that into the deep-partial
 * patch `adjust.set` takes and into the live override the preview follows
 * while the thumb moves (I19: onInput = the override, onCommit = the patch).
 * DOM-free, unit-tested.
 */
import { mergeAdjust, type AdjustParams, type AdjustPatch, type HslKey, type ParamGroup, type RangeName } from "../../media/grade/schema";

/** "color.temp", 20 → { color: { temp: 20 } } */
export function patchAt(path: string, value: number): AdjustPatch {
  const [group, key] = path.split(".");
  if (!group || !key) throw new Error(`bad grade path "${path}"`);
  return { [group]: { [key]: value } } as AdjustPatch;
}

/** ("blue", "saturation", -40) → { hsl: { ranges: { blue: { saturation: -40 } } } } */
export function hslPatch(range: RangeName, key: HslKey, value: number): AdjustPatch {
  return { hsl: { ranges: { [range]: { [key]: value } } } } as AdjustPatch;
}

/** the grade as the preview should show it while a slider moves */
export const withPatch = (a: AdjustParams, patch: AdjustPatch): AdjustParams => mergeAdjust(a, patch);

/** a group with any non-zero value (its reset button lights up) */
export function groupTouched(a: AdjustParams, group: ParamGroup): boolean {
  return Object.values(a[group]).some((v) => v !== 0);
}

/** a range with any non-zero value (the dot on its circle) */
export function rangeTouched(a: AdjustParams, range: RangeName): boolean {
  const r = a.hsl.ranges[range];
  return r.hue !== 0 || r.saturation !== 0 || r.brightness !== 0;
}
