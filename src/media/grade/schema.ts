/**
 * The colour-grade parameters, SCHEMA FIRST (FP1-3, spec 3.1 + pack §4): this
 * zod schema is the single source of truth for every range, default and
 * description — the Inspector's sliders, the `adjust.*` commands, the agent
 * docs, the bake and the tests all derive from it. Beside each field sits the
 * UI metadata the slider needs (label, group, bipolar or unipolar, the
 * gradient the track paints) — declared ONCE, in `param()`, so a range typed
 * into UI code would be a bug.
 *
 * Values are -100..100 (bipolar, centred) or 0..100 (unipolar); 0 is
 * identity everywhere. `enabled` is the CapCut-style bypass: the sliders keep
 * their values, nothing is applied. `lut` is RESERVED (a schema slot, no UI
 * in this pack); keyframes are not modelled but every parameter is a plain
 * number so one can become a track later.
 */
import { z } from "zod";

export const RANGE_NAMES = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "magenta"] as const;
export type RangeName = (typeof RANGE_NAMES)[number];

/** the hue each range is centred on (degrees) — the masks in bake.ts are ±30° with 15° soft edges */
export const RANGE_HUES: Record<RangeName, number> = { red: 0, orange: 30, yellow: 60, green: 120, teal: 180, blue: 240, purple: 270, magenta: 300 };

export type ParamGroup = "color" | "lightness" | "effects";

export interface ParamMeta {
  /** "color.temp" — the path under `adjust` */
  path: string;
  group: ParamGroup;
  key: string;
  label: string;
  min: number;
  max: number;
  def: number;
  /** centred at 0 (a slider with ticks at 0) vs starting at the left */
  bipolar: boolean;
  /** what the eye sees — also the zod description agents read */
  describe: string;
  /** a CSS gradient for the slider track — content, not theme (the ramp means what the parameter means) */
  gradient?: string;
}

/** every Basic-tab parameter, in ref-03's order; the tabs iterate this, never a hand list */
export const PARAMS: ParamMeta[] = [];

const bipolar = (group: ParamGroup, key: string, label: string, describe: string, gradient?: string) => {
  PARAMS.push({ path: `${group}.${key}`, group, key, label, min: -100, max: 100, def: 0, bipolar: true, describe, gradient });
  return z.number().min(-100).max(100).describe(describe);
};
const unipolar = (group: ParamGroup, key: string, label: string, describe: string, gradient?: string) => {
  PARAMS.push({ path: `${group}.${key}`, group, key, label, min: 0, max: 100, def: 0, bipolar: false, describe, gradient });
  return z.number().min(0).max(100).describe(describe);
};

// the track ramps (ref-03): temp blue→yellow, tint green→magenta, saturation gray→red
export const GRADIENTS = {
  temp: "linear-gradient(90deg, #3d7dff 0%, #b9b9b9 50%, #ffb43a 100%)",
  tint: "linear-gradient(90deg, #3fbf5a 0%, #b9b9b9 50%, #e05ad6 100%)",
  saturation: "linear-gradient(90deg, #8a8a8a 0%, #e03a3a 100%)",
  hue: "linear-gradient(90deg, #ff3b3b 0%, #ffd23b 17%, #3bff5a 33%, #3bf0ff 50%, #3b5bff 67%, #e03bff 83%, #ff3b3b 100%)",
  hslSaturation: "linear-gradient(90deg, #8a8a8a 0%, #e03a3a 100%)",
  brightness: "linear-gradient(90deg, #1a1a1a 0%, #f2f2f2 100%)",
} as const;

export const ColorSchema = z
  .object({
    temp: bipolar("color", "temp", "Temp", "Temp: negative = cooler / blue, positive = warmer / yellow", GRADIENTS.temp),
    tint: bipolar("color", "tint", "Tint", "Tint: negative = green, positive = magenta", GRADIENTS.tint),
    saturation: bipolar("color", "saturation", "Saturation", "Saturation: -100 = gray, 0 = as shot, +100 = twice the colour", GRADIENTS.saturation),
  })
  .describe("white balance and colour strength");

export const LightnessSchema = z
  .object({
    exposure: bipolar("lightness", "exposure", "Exposure", "Exposure: ±100 = ±2 stops of light, before everything else"),
    contrast: bipolar("lightness", "contrast", "Contrast", "Contrast: pushes tones away from (or toward) middle gray"),
    highlight: bipolar("lightness", "highlight", "Highlight", "Highlight: brightens or darkens the bright regions only"),
    shadow: bipolar("lightness", "shadow", "Shadow", "Shadow: lifts or deepens the dark regions only"),
    whites: bipolar("lightness", "whites", "Whites", "Whites: moves the brightest tones (the white point)"),
    blacks: bipolar("lightness", "blacks", "Blacks", "Blacks: moves the darkest tones (the black point)"),
    brilliance: bipolar("lightness", "brilliance", "Brilliance", "Brilliance: lifts shadows and adds midtone punch (an approximation of CapCut's local-contrast brilliance)"),
  })
  .describe("tone controls, in the order they are applied after exposure");

const FEATHER_DESCRIBE = "Feather: softens the frame's edges to transparent — a soft border that fades out, the way a masked clip's feather does in CapCut; at 100 the band is a quarter of the short side (a spatial pass; in the Studio the layer beneath shows through)";

export const EffectsSchema = z
  .object({
    sharpen: unipolar("effects", "sharpen", "Sharpen", "Sharpen: an unsharp mask on fine detail (a spatial pass, not in the LUT)"),
    clarity: unipolar("effects", "clarity", "Clarity", "Clarity: local contrast on mid-size detail (a spatial pass)"),
    particles: unipolar("effects", "particles", "Particles", "Particles: film-grain noise (a spatial pass)"),
    fade: unipolar("effects", "fade", "Fade", "Fade: lifts the blacks toward gray for a washed, filmic look"),
    vignette: bipolar("effects", "vignette", "Vignette", "Vignette: darkens (positive) or lightens (negative) the corners (a spatial pass)"),
    // 2026-10-11: a stored grade from before this knob has no `feather` — it reads 0 (the bytes stay as they are until the next write)
    feather: unipolar("effects", "feather", "Feather", FEATHER_DESCRIBE).default(0).describe(FEATHER_DESCRIBE),
  })
  .describe("finishing effects; the unipolar ones start at the left");

// the HSL sliders' range — declared once, the schema and the tab metadata read the same numbers
const HSL_MIN = -100;
const HSL_MAX = 100;

export const HslRangeSchema = z
  .object({
    hue: z.number().min(HSL_MIN).max(HSL_MAX).describe("Hue: rotates this colour range's hue (±100 = ±30°)"),
    saturation: z.number().min(HSL_MIN).max(HSL_MAX).describe("Saturation of this colour range: -100 = gray, +100 = twice"),
    brightness: z.number().min(HSL_MIN).max(HSL_MAX).describe("Brightness of this colour range"),
  })
  .describe("one of the eight hue ranges");

export type HslKey = "hue" | "saturation" | "brightness";

/** the HSL tab's three rows, in ref-04's order — the tab iterates this, never a hand list */
export const HSL_PARAMS: readonly { key: HslKey; label: string; min: number; max: number; def: number; gradient: string }[] = [
  { key: "hue", label: "Hue", min: HSL_MIN, max: HSL_MAX, def: 0, gradient: GRADIENTS.hue },
  { key: "saturation", label: "Saturation", min: HSL_MIN, max: HSL_MAX, def: 0, gradient: GRADIENTS.hslSaturation },
  { key: "brightness", label: "Brightness", min: HSL_MIN, max: HSL_MAX, def: 0, gradient: GRADIENTS.brightness },
];

export const HslSchema = z
  .object({
    enabled: z.boolean().describe("the HSL section's bypass"),
    ranges: z.object(Object.fromEntries(RANGE_NAMES.map((n) => [n, HslRangeSchema])) as Record<RangeName, typeof HslRangeSchema>).describe("per-range hue / saturation / brightness"),
  })
  .describe("selective colour: eight hue ranges with soft-edged masks");

export const LutSchema = z
  .object({
    id: z.string().nullable().describe("RESERVED — a LUT catalog id; null = none (no UI in this pack)"),
    intensity: z.number().min(0).max(100).describe("RESERVED — how much of the LUT applies"),
  })
  .describe("reserved LUT slot");

export const AdjustSchema = z
  .object({
    enabled: z.boolean().describe("the Adjust section's bypass: false keeps every value but applies nothing"),
    color: ColorSchema,
    lightness: LightnessSchema,
    effects: EffectsSchema,
    hsl: HslSchema,
    lut: LutSchema,
  })
  .describe("a node's colour grade (node.data.adjust); every value is 0 = identity; the whole per-pixel chain bakes into one LUT so the preview IS the export");
export type AdjustParams = z.infer<typeof AdjustSchema>;
export type HslRange = z.infer<typeof HslRangeSchema>;

const zeroRange = (): HslRange => ({ hue: 0, saturation: 0, brightness: 0 });

/** identity — what a node without `adjust` means */
export function defaultAdjust(): AdjustParams {
  return {
    enabled: true,
    color: { temp: 0, tint: 0, saturation: 0 },
    lightness: { exposure: 0, contrast: 0, highlight: 0, shadow: 0, whites: 0, blacks: 0, brilliance: 0 },
    effects: { sharpen: 0, clarity: 0, particles: 0, fade: 0, vignette: 0, feather: 0 },
    hsl: { enabled: false, ranges: Object.fromEntries(RANGE_NAMES.map((n) => [n, zeroRange()])) as Record<RangeName, HslRange> },
    lut: { id: null, intensity: 100 },
  };
}
export const DEFAULT_ADJUST: Readonly<AdjustParams> = Object.freeze(defaultAdjust());

/**
 * A deep-partial of the grade — what `adjust.set` takes. Unknown keys are
 * refused at EVERY level (`.strict()` on each nested object — an agent's
 * `{ color: { temperature: 5 } }` must be BAD_PARAMS, not a silent no-op;
 * review N1). The reserved `lut` slot is NOT patchable until a LUT catalog
 * exists (nothing would apply it, and a stored id would confuse "pristine").
 */
const rangePatch = HslRangeSchema.partial().strict();
export const AdjustPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    color: ColorSchema.partial().strict().optional(),
    lightness: LightnessSchema.partial().strict().optional(),
    effects: EffectsSchema.partial().strict().optional(),
    hsl: z
      .object({
        enabled: z.boolean().optional(),
        ranges: z
          .object(Object.fromEntries(RANGE_NAMES.map((n) => [n, rangePatch.optional()])) as Record<RangeName, z.ZodOptional<typeof rangePatch>>)
          .partial()
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .describe("a deep-partial grade: only the fields given change; unknown keys are refused at every level");
export type AdjustPatch = z.infer<typeof AdjustPatchSchema>;

/** base ⊕ patch, deep, never mutating either (the reserved `lut` slot rides through untouched) */
export function mergeAdjust(base: AdjustParams, patch: AdjustPatch): AdjustParams {
  const ranges = { ...base.hsl.ranges } as Record<RangeName, HslRange>;
  for (const n of RANGE_NAMES) if (patch.hsl?.ranges?.[n]) ranges[n] = { ...base.hsl.ranges[n], ...patch.hsl.ranges[n] };
  return {
    enabled: patch.enabled ?? base.enabled,
    color: { ...base.color, ...patch.color },
    lightness: { ...base.lightness, ...patch.lightness },
    effects: { ...base.effects, ...patch.effects },
    hsl: { enabled: patch.hsl?.enabled ?? base.hsl.enabled, ranges },
    lut: { ...base.lut },
  };
}

/** every knob at its identity value (regardless of the enabled flags) */
export function isIdentity(a: AdjustParams): boolean {
  const zero = (o: Record<string, number>) => Object.values(o).every((v) => v === 0);
  return zero(a.color) && zero(a.lightness) && zero(a.effects) && RANGE_NAMES.every((n) => zero(a.hsl.ranges[n])) && a.lut.id === null;
}

/** does this grade change ANY pixel — the bypasses honoured (what the renderer asks) */
export function isEffective(a: AdjustParams): boolean {
  if (!a.enabled) return false;
  const zero = (o: Record<string, number>) => Object.values(o).every((v) => v === 0);
  if (!zero(a.color) || !zero(a.lightness) || !zero(a.effects)) return true;
  return a.hsl.enabled && RANGE_NAMES.some((n) => !zero(a.hsl.ranges[n]));
}

/** the spatial passes are separate from the LUT — the renderer skips them when all five are 0 (fade lives in the LUT) */
export function hasSpatial(a: AdjustParams): boolean {
  return a.enabled && (a.effects.sharpen !== 0 || a.effects.clarity !== 0 || a.effects.particles !== 0 || a.effects.vignette !== 0 || a.effects.feather !== 0);
}

/**
 * The grade's CANONICAL string: every value in SCHEMA order (PARAMS, then the
 * ranges × HSL_PARAMS, the flags, the lut slot) — independent of the key
 * order an object happens to carry, so a grade read from an older or
 * hand-written document compares equal to the same grade rebuilt by zod
 * (review N2: hash-by-Object.values made `adjust.set` with the SAME value
 * take an undo step once per node). Equality decisions use this string; the
 * 32-bit hash below is only a cache key.
 */
export function adjustKey(a: AdjustParams): string {
  const parts: (number | string)[] = [a.enabled ? 1 : 0];
  for (const p of PARAMS) parts.push((a[p.group] as Record<string, number>)[p.key]);
  parts.push(a.hsl.enabled ? 1 : 0);
  for (const n of RANGE_NAMES) for (const p of HSL_PARAMS) parts.push(a.hsl.ranges[n][p.key]);
  parts.push(a.lut.id ?? "", a.lut.intensity);
  return parts.join(",");
}

/** a stable fingerprint of the values (the graded-thumbnail and LUT cache key) — FNV-1a over adjustKey */
export function adjustHash(a: AdjustParams): string {
  const s = adjustKey(a);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

const DEFAULT_KEY = adjustKey(DEFAULT_ADJUST);

/** equal to the default grade — every value 0 AND the default flags (On, HSL off): what is stored as NOTHING */
export function isDefaultAdjust(a: AdjustParams): boolean {
  return adjustKey(a) === DEFAULT_KEY;
}

const validated = new WeakMap<object, AdjustParams | null>();

/**
 * What a node's stored `adjust` MEANS: the grade when it validates, identity
 * when it is absent or malformed (a hand-edited or older document — the
 * stored bytes stay as they are until the next write, in I20's spirit; the
 * tabs and the renderer never see a half-shaped object, review N3). Memoized
 * per object so React selectors keep a stable reference.
 */
export function adjustOf(raw: unknown): AdjustParams {
  if (raw === null || typeof raw !== "object") return DEFAULT_ADJUST;
  const hit = validated.get(raw);
  if (hit !== undefined) return hit ?? DEFAULT_ADJUST;
  const p = AdjustSchema.safeParse(raw);
  validated.set(raw, p.success ? p.data : null);
  return p.success ? p.data : DEFAULT_ADJUST;
}

/** the parameters of one group (the Basic tab's three blocks) */
export const paramsOf = (group: ParamGroup): ParamMeta[] => PARAMS.filter((p) => p.group === group);
