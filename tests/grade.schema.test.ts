/**
 * FP1-3 — AdjustSchema is the single source of truth: ranges, defaults,
 * descriptions, the UI metadata declared beside each field, the deep-partial
 * patch, merge, identity and the thumbnail hash.
 */
import { describe, expect, it } from "vitest";
import {
  AdjustPatchSchema,
  AdjustSchema,
  DEFAULT_ADJUST,
  HSL_PARAMS,
  PARAMS,
  RANGE_HUES,
  RANGE_NAMES,
  adjustHash,
  adjustKey,
  adjustOf,
  defaultAdjust,
  hasSpatial,
  isDefaultAdjust,
  isEffective,
  isIdentity,
  mergeAdjust,
  paramsOf,
  type AdjustParams,
} from "../src/media/grade/schema";

describe("AdjustSchema", () => {
  it("the default grade validates, is identity, and every field carries a description", () => {
    expect(AdjustSchema.safeParse(defaultAdjust()).success).toBe(true);
    expect(isIdentity(DEFAULT_ADJUST)).toBe(true);
    expect(isEffective(DEFAULT_ADJUST)).toBe(false);
    expect(AdjustSchema.description).toMatch(/preview IS the export/);
    for (const p of PARAMS) expect(p.describe.length, p.path).toBeGreaterThan(10);
    const walk = (s: unknown, path: string) => {
      const shape = (s as { shape?: Record<string, unknown> }).shape;
      if (!shape) return;
      for (const [k, v] of Object.entries(shape)) {
        const d = (v as { description?: string }).description;
        const inner = (v as { shape?: unknown }).shape;
        if (!inner) expect(d, `${path}.${k} needs a .describe()`).toBeTruthy();
        walk(v, `${path}.${k}`);
      }
    };
    walk(AdjustSchema, "adjust");
  });

  it("ranges: bipolar -100…100, unipolar 0…100; out of range refused; the lut slot is reserved", () => {
    const ok = (patch: object) => AdjustSchema.safeParse(mergeAdjust(defaultAdjust(), patch)).success;
    expect(ok({ color: { temp: 100 } })).toBe(true);
    expect(ok({ color: { temp: -100 } })).toBe(true);
    expect(ok({ color: { temp: 101 } })).toBe(false);
    expect(ok({ effects: { fade: 0 } })).toBe(true);
    expect(ok({ effects: { fade: -1 } })).toBe(false); // unipolar
    expect(ok({ effects: { vignette: -100 } })).toBe(true); // vignette is bipolar
    expect(ok({ hsl: { ranges: { red: { hue: 100 } } } })).toBe(true);
    expect(ok({ hsl: { ranges: { red: { hue: 150 } } } })).toBe(false);
    expect(AdjustSchema.safeParse({ ...defaultAdjust(), lut: { id: null, intensity: 101 } }).success).toBe(false); // the stored shape still bounds the reserved slot
    expect(DEFAULT_ADJUST.lut).toEqual({ id: null, intensity: 100 });
  });

  it("the UI metadata mirrors the schema: 16 Basic params in three groups, ref-03's polarity, gradients where the eye needs them", () => {
    expect(PARAMS.map((p) => p.path)).toEqual([
      "color.temp",
      "color.tint",
      "color.saturation",
      "lightness.exposure",
      "lightness.contrast",
      "lightness.highlight",
      "lightness.shadow",
      "lightness.whites",
      "lightness.blacks",
      "lightness.brilliance",
      "effects.sharpen",
      "effects.clarity",
      "effects.particles",
      "effects.fade",
      "effects.vignette",
      "effects.feather",
    ]);
    expect(paramsOf("color").map((p) => p.key)).toEqual(["temp", "tint", "saturation"]);
    expect(paramsOf("effects").filter((p) => !p.bipolar).map((p) => p.key)).toEqual(["sharpen", "clarity", "particles", "fade", "feather"]);
    expect(PARAMS.find((p) => p.path === "effects.vignette")?.bipolar).toBe(true);
    for (const p of PARAMS) {
      expect(p.def).toBe(0);
      expect(p.min).toBe(p.bipolar ? -100 : 0);
      expect(p.max).toBe(100);
    }
    expect(PARAMS.find((p) => p.key === "temp")?.gradient).toMatch(/linear-gradient/);
    expect(HSL_PARAMS.map((p) => p.key)).toEqual(["hue", "saturation", "brightness"]);
    expect(RANGE_NAMES).toHaveLength(8);
    expect(RANGE_HUES.magenta).toBe(300);
  });

  it("AdjustPatchSchema is a deep partial that refuses unknown keys AT EVERY LEVEL and the reserved lut slot; mergeAdjust is deep and never mutates", () => {
    expect(AdjustPatchSchema.safeParse({ color: { temp: 10 } }).success).toBe(true);
    expect(AdjustPatchSchema.safeParse({ hsl: { ranges: { blue: { saturation: -20 } } } }).success).toBe(true);
    expect(AdjustPatchSchema.safeParse({ hsl: { enabled: true } }).success).toBe(true); // a flag alone is fine
    expect(AdjustPatchSchema.safeParse({ colour: { temp: 10 } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ color: { temp: 500 } }).success).toBe(false);
    // review N1: an agent's typo must be refused, never stripped into a silent no-op
    expect(AdjustPatchSchema.safeParse({ color: { temperature: 5 } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ lightness: { exposur: 3 } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ hsl: { foo: 1 } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ hsl: { ranges: { blu: { hue: 5 } } } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ hsl: { ranges: { blue: { hu: 5 } } } }).success).toBe(false);
    expect(AdjustPatchSchema.safeParse({ lut: { intensity: 50 } }).success).toBe(false); // reserved — not patchable yet
    expect(mergeAdjust(defaultAdjust(), { color: { temp: 1 } }).lut).toEqual(DEFAULT_ADJUST.lut); // and it rides through untouched
    const base = defaultAdjust();
    const next = mergeAdjust(base, { color: { temp: 10 }, hsl: { enabled: true, ranges: { blue: { saturation: -20 } } } });
    expect(next.color).toEqual({ temp: 10, tint: 0, saturation: 0 });
    expect(next.hsl.enabled).toBe(true);
    expect(next.hsl.ranges.blue).toEqual({ hue: 0, saturation: -20, brightness: 0 });
    expect(next.hsl.ranges.red).toEqual({ hue: 0, saturation: 0, brightness: 0 });
    expect(base.color.temp).toBe(0); // untouched
    expect(isIdentity(next)).toBe(false);
    expect(isEffective(next)).toBe(true);
    expect(isEffective({ ...next, enabled: false })).toBe(false); // the bypass
    expect(isEffective(mergeAdjust(base, { hsl: { enabled: false, ranges: { red: { hue: 50 } } } }))).toBe(false); // HSL bypassed
    expect(hasSpatial(mergeAdjust(base, { effects: { sharpen: 30 } }))).toBe(true);
    expect(hasSpatial(mergeAdjust(base, { effects: { fade: 30 } }))).toBe(false); // fade is in the LUT
    expect(hasSpatial(mergeAdjust(base, { effects: { feather: 10 } }))).toBe(true); // the feather is a spatial pass (an alpha border)
    // a grade stored before the feather knob existed has no `feather` — it parses as 0, never as "malformed → identity"
    const { effects: stored, ...rest } = defaultAdjust();
    const { feather: _f, ...oldEffects } = stored;
    const parsed = AdjustSchema.safeParse({ ...rest, effects: { ...oldEffects, vignette: 20 } });
    expect(parsed.success && parsed.data.effects).toEqual({ ...oldEffects, vignette: 20, feather: 0 });
  });

  it("adjustHash changes with any value and is stable for equal grades", () => {
    const a = defaultAdjust();
    const b = mergeAdjust(a, { lightness: { exposure: 1 } });
    expect(adjustHash(a)).toBe(adjustHash(defaultAdjust()));
    expect(adjustHash(a)).not.toBe(adjustHash(b));
    expect(adjustHash(b)).not.toBe(adjustHash(mergeAdjust(a, { hsl: { ranges: { teal: { brightness: 1 } } } })));
    expect(adjustHash(a)).toMatch(/^[0-9a-f]{1,8}$/);
  });

  it("adjustKey is the canonical value string — key ORDER does not matter (review N2); isDefaultAdjust honours the flags", () => {
    const shaped = mergeAdjust(defaultAdjust(), { color: { saturation: 5 } });
    const reordered = { ...shaped, color: { saturation: 5, tint: 0, temp: 0 } } as AdjustParams; // an older / hand-written document
    expect(adjustKey(reordered)).toBe(adjustKey(shaped));
    expect(adjustHash(reordered)).toBe(adjustHash(shaped));
    expect(adjustKey(shaped)).not.toBe(adjustKey(defaultAdjust()));
    expect(isDefaultAdjust(defaultAdjust())).toBe(true);
    expect(isDefaultAdjust({ ...defaultAdjust(), enabled: false })).toBe(false); // bypassed but all zeros: still STORED
    expect(isIdentity({ ...defaultAdjust(), enabled: false })).toBe(true); // …while isIdentity asks only about the values
    expect(isDefaultAdjust(shaped)).toBe(false);
  });

  it("adjustOf: a valid stored grade comes back validated (memoized per object), a malformed or absent one reads as identity (review N3)", () => {
    const good = mergeAdjust(defaultAdjust(), { color: { temp: 10 } });
    expect(adjustOf(good)).toEqual(good);
    expect(adjustOf(good)).toBe(adjustOf(good)); // the same object → the same answer (React selectors stay stable)
    expect(adjustOf(undefined)).toBe(DEFAULT_ADJUST);
    expect(adjustOf(null)).toBe(DEFAULT_ADJUST);
    expect(adjustOf("nope")).toBe(DEFAULT_ADJUST);
    expect(adjustOf({ ...good, hsl: { enabled: false, ranges: {} } })).toBe(DEFAULT_ADJUST); // half a shape
    expect(adjustOf({ ...good, color: { temp: 500, tint: 0, saturation: 0 } })).toBe(DEFAULT_ADJUST); // out of range
  });
});
