/**
 * The export hook (FP1-3, spec 3.7) — INTERFACE ONLY. A future export phase
 * turns a grade into an ffmpeg filter chain; this is its contract: the baked
 * LUT (the whole per-pixel chain, applied once with `lut3d`) plus the spatial
 * passes in order, each with a documented ffmpeg mapping. The preview renders
 * the same LUT and approximates the same spatial passes — "near-identical",
 * never a different formula.
 *
 *   sharpen   → unsharp=luma_msize_x=5:luma_msize_y=5:luma_amount=<0…1.5>
 *   clarity   → unsharp with a wider mask (13×13) and a lower amount (local contrast)
 *   vignette  → vignette=angle=<PI/5…PI/2.5>  (negative values: handled as a lightening overlay)
 *   particles → noise=alls=<0…40>:allf=t+u
 *   feather   → format=rgba,geq=a='255*clip(min(X,W-X)/B,0,1)*clip(min(Y,H-Y)/B,0,1)'  (B = <0…0.25> × min(W,H): a linear ramp
 *               where the shader eases — near-identical, stated)
 *
 * Nothing here runs ffmpeg; the export phase reads this shape.
 */
import { bakeLut, LUT_SIZE } from "./bake";
import { hasSpatial, type AdjustParams } from "./schema";

export interface SpatialPass {
  filter: "unsharp" | "vignette" | "noise" | "geq";
  /** why this pass exists in the chain (the parameter that drove it) */
  source: "sharpen" | "clarity" | "vignette" | "particles" | "feather";
  /** the ffmpeg argument string the mapping above prescribes */
  args: string;
  /** the 0…100 (or -100…100) value it came from */
  amount: number;
}

export interface ExportFilterGraph {
  lut: Float32Array;
  lutSize: number;
  /** red varies fastest — the .cube / lut3d order */
  lutOrder: "r-fastest";
  spatial: SpatialPass[];
}

export function toExportFilterGraph(a: AdjustParams): ExportFilterGraph {
  const spatial: SpatialPass[] = [];
  if (hasSpatial(a)) {
    const e = a.effects;
    if (e.sharpen > 0) spatial.push({ filter: "unsharp", source: "sharpen", amount: e.sharpen, args: `luma_msize_x=5:luma_msize_y=5:luma_amount=${((e.sharpen / 100) * 1.5).toFixed(3)}` });
    if (e.clarity > 0) spatial.push({ filter: "unsharp", source: "clarity", amount: e.clarity, args: `luma_msize_x=13:luma_msize_y=13:luma_amount=${((e.clarity / 100) * 0.8).toFixed(3)}` });
    if (e.vignette !== 0) spatial.push({ filter: "vignette", source: "vignette", amount: e.vignette, args: `angle=${(Math.PI / 5 + (Math.abs(e.vignette) / 100) * (Math.PI / 2.5 - Math.PI / 5)).toFixed(4)}${e.vignette < 0 ? ":mode=backward" : ""}` });
    if (e.particles > 0) spatial.push({ filter: "noise", source: "particles", amount: e.particles, args: `alls=${Math.round((e.particles / 100) * 40)}:allf=t+u` });
    if (e.feather > 0) {
      const band = ((e.feather / 100) * 0.25).toFixed(4);
      spatial.push({ filter: "geq", source: "feather", amount: e.feather, args: `format=rgba,geq=a='255*clip(min(X,W-X)/(${band}*min(W,H)),0,1)*clip(min(Y,H-Y)/(${band}*min(W,H)),0,1)'` });
    }
  }
  return { lut: bakeLut(a), lutSize: LUT_SIZE, lutOrder: "r-fastest", spatial };
}
