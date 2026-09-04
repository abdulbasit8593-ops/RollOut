/**
 * The colour math (FP1-3, spec 3.2) — pure, DOM-free, unit-tested. ONE chain,
 * `gradePixel`, turns an sRGB pixel (0…1) into the graded pixel; `bakeLut`
 * samples that chain on a 33³ grid so the renderer (a 3D-LUT pass) and the
 * export (`lut3d`) apply exactly the same thing: preview = export by
 * construction. Order of operations (documented in color-pipeline.md):
 *
 *   exposure → white balance (temp / tint as channel gains) → contrast (pivot
 *   0.5) → tone (highlight / shadow / whites / blacks as smooth luma-region
 *   weights) → brilliance (shadow lift + midtone S — an APPROXIMATION of a
 *   local-contrast operator) → saturation (about luma) → HSL (per-range masks
 *   in hue space, ±30° with 15° soft edges) → fade (a black-point lift)
 *
 * Everything runs in sRGB space (an approximation the docs state); sharpen,
 * clarity, vignette and particles are SPATIAL and live in the renderer's
 * second pass, not here.
 */
import { RANGE_HUES, RANGE_NAMES, type AdjustParams } from "./schema";

export const LUT_SIZE = 33;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** hue window: 1 inside ±30° of the centre, fading to 0 over the next 15° */
function hueMask(h: number, centre: number): number {
  let d = Math.abs(h - centre) % 360;
  if (d > 180) d = 360 - d;
  if (d <= 30) return 1;
  if (d >= 45) return 0;
  return 1 - (d - 30) / 15;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 1e-9) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  return [h, max > 1e-9 ? d / max : 0, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) [r, g, b] = [c, x, 0];
  else if (hh < 2) [r, g, b] = [x, c, 0];
  else if (hh < 3) [r, g, b] = [0, c, x];
  else if (hh < 4) [r, g, b] = [0, x, c];
  else if (hh < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [r + m, g + m, b + m];
}

/** everything the per-pixel chain needs, precomputed once per bake */
interface Prepared {
  gain: number;
  rGain: number;
  gGain: number;
  bGain: number;
  contrast: number;
  highlight: number;
  shadow: number;
  whites: number;
  blacks: number;
  brilliance: number;
  saturation: number;
  fade: number;
  hsl: { centre: number; hue: number; sat: number; bri: number }[];
}

export function prepare(a: AdjustParams): Prepared | null {
  if (!a.enabled) return null;
  const c = a.color;
  const l = a.lightness;
  const t = c.temp / 100;
  const tint = c.tint / 100;
  const hsl = a.hsl.enabled
    ? RANGE_NAMES.filter((n) => a.hsl.ranges[n].hue !== 0 || a.hsl.ranges[n].saturation !== 0 || a.hsl.ranges[n].brightness !== 0).map((n) => ({
        centre: RANGE_HUES[n],
        hue: (a.hsl.ranges[n].hue / 100) * 30,
        sat: a.hsl.ranges[n].saturation / 100,
        bri: a.hsl.ranges[n].brightness / 100,
      }))
    : [];
  return {
    gain: Math.pow(2, (l.exposure / 100) * 2),
    rGain: 1 + 0.25 * t + 0.08 * tint,
    gGain: 1 - 0.2 * tint,
    bGain: 1 - 0.25 * t + 0.08 * tint,
    contrast: 1 + l.contrast / 100,
    highlight: (l.highlight / 100) * 0.25,
    shadow: (l.shadow / 100) * 0.25,
    whites: (l.whites / 100) * 0.15,
    blacks: (l.blacks / 100) * 0.15,
    brilliance: l.brilliance / 100,
    saturation: 1 + c.saturation / 100,
    fade: (a.effects.fade / 100) * 0.25,
    hsl,
  };
}

/** the per-pixel chain; `p` from prepare() (null = bypassed: identity) */
export function gradePrepared(r: number, g: number, b: number, p: Prepared | null): [number, number, number] {
  if (!p) return [r, g, b];
  // 1. exposure (stops) — before everything, like a camera
  r *= p.gain;
  g *= p.gain;
  b *= p.gain;
  // 2. white balance as channel gains
  r *= p.rGain;
  g *= p.gGain;
  b *= p.bGain;
  // 3. contrast about middle gray
  r = 0.5 + (r - 0.5) * p.contrast;
  g = 0.5 + (g - 0.5) * p.contrast;
  b = 0.5 + (b - 0.5) * p.contrast;
  // 4. tone: smooth luma-region weights (the regions overlap on purpose — no seams)
  let L = clamp01(luma(r, g, b));
  const tone = p.highlight * smooth(0.45, 1, L) + p.shadow * (1 - smooth(0, 0.55, L)) + p.whites * smooth(0.75, 1, L) + p.blacks * (1 - smooth(0, 0.25, L));
  r += tone;
  g += tone;
  b += tone;
  // 5. brilliance ≈ a luma-weighted shadow lift + a mild midtone S-curve (documented approximation)
  if (p.brilliance !== 0) {
    L = clamp01(luma(r, g, b));
    const lift = p.brilliance * 0.15 * (1 - L);
    const s = p.brilliance * 0.2 * (L - 0.5) * (1 - Math.abs(L - 0.5) * 2);
    r += lift + s;
    g += lift + s;
    b += lift + s;
  }
  // 6. saturation about luma
  if (p.saturation !== 1) {
    L = luma(r, g, b);
    r = L + (r - L) * p.saturation;
    g = L + (g - L) * p.saturation;
    b = L + (b - L) * p.saturation;
  }
  // 7. HSL: soft hue-window masks, hue rotate / saturation / brightness per range
  if (p.hsl.length) {
    r = clamp01(r);
    g = clamp01(g);
    b = clamp01(b);
    let [h, s, v] = rgbToHsv(r, g, b);
    if (s > 0.02) {
      let dh = 0;
      let sMul = 1;
      let vMul = 1;
      for (const range of p.hsl) {
        const m = hueMask(h, range.centre);
        if (m === 0) continue;
        dh += m * range.hue;
        sMul *= 1 + m * range.sat;
        vMul *= 1 + m * range.bri * 0.5;
      }
      [r, g, b] = hsvToRgb(h + dh, clamp01(s * sMul), clamp01(v * vMul));
    }
  }
  // 8. fade: lift the black point toward gray
  if (p.fade !== 0) {
    r = p.fade + r * (1 - p.fade);
    g = p.fade + g * (1 - p.fade);
    b = p.fade + b * (1 - p.fade);
  }
  return [clamp01(r), clamp01(g), clamp01(b)];
}

/** one pixel through the whole chain (tests, the eyedropper) */
export function gradePixel(rgb: readonly [number, number, number], a: AdjustParams): [number, number, number] {
  return gradePrepared(rgb[0], rgb[1], rgb[2], prepare(a));
}

/**
 * The 33³ LUT: RGB triples, RED varying fastest (the .cube / lut3d order), each
 * sample the chain's answer for the grid colour. Float for tests and export;
 * the renderer quantizes to 8 bits when uploading.
 */
export function bakeLut(a: AdjustParams, size = LUT_SIZE): Float32Array {
  const p = prepare(a);
  const out = new Float32Array(size * size * size * 3);
  let i = 0;
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const [r, g, b] = gradePrepared(ri / (size - 1), gi / (size - 1), bi / (size - 1), p);
        out[i++] = r;
        out[i++] = g;
        out[i++] = b;
      }
    }
  }
  return out;
}

/** the identity LUT of the same layout (what an untouched node means) */
export function identityLut(size = LUT_SIZE): Float32Array {
  const out = new Float32Array(size * size * size * 3);
  let i = 0;
  for (let bi = 0; bi < size; bi++) for (let gi = 0; gi < size; gi++) for (let ri = 0; ri < size; ri++) {
    out[i++] = ri / (size - 1);
    out[i++] = gi / (size - 1);
    out[i++] = bi / (size - 1);
  }
  return out;
}

/** the LUT as 8-bit RGBA (alpha 255) — the renderer's texture upload */
export function lutToRgba8(lut: Float32Array): Uint8Array {
  const n = lut.length / 3;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = Math.round(clamp01(lut[i * 3]) * 255);
    out[i * 4 + 1] = Math.round(clamp01(lut[i * 3 + 1]) * 255);
    out[i * 4 + 2] = Math.round(clamp01(lut[i * 3 + 2]) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}
