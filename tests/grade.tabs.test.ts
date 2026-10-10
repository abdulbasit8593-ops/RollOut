/**
 * FP1-3 — the Basic / HSL tabs: the pure helpers (a slider's path → the
 * deep-partial patch `adjust.set` takes, the live preview merge, the touched
 * flags), the eyedropper maths (object-fit: contain geometry, hue → nearest
 * range with wrap, gray picks nothing), and the source contract: the tabs
 * iterate the schema's PARAMS / HSL_PARAMS (no retyped range), every commit
 * is a command (I18), every input the live override (I19), no store writes,
 * and register.ts serves the real tabs.
 */
import { describe, expect, it } from "vitest";
import { AdjustPatchSchema, HSL_PARAMS, PARAMS, defaultAdjust } from "../src/media/grade/schema";
import { groupTouched, hslPatch, patchAt, rangeTouched, withPatch } from "../src/inspector/grade/gradeEdit";
import { containRect, hueOf, nearestRange, sourcePoint } from "../src/inspector/grade/eyedropper";
import { fromTrack, roundTo, snapTrack, toTrack } from "../src/inspector/sliderMath";

const SOURCES = import.meta.glob("/src/inspector/{grade/BasicTab.tsx,grade/HslTab.tsx,sections/adjust.tsx,register.ts,SliderRow.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("SliderRow's keyboard step (review N4 / N8)", () => {
  it("a key step to ±1 or ±2 on a bipolar row must NOT be pulled back to the snap point — the key-up commit skips the snap; an emptied readout is a cancel", () => {
    const range = { min: -100, max: 100, scale: "linear" as const };
    const zero = toTrack(0, range);
    for (const v of [1, 2, -2]) {
      expect(snapTrack(toTrack(v, range), [zero], 12)).toBe(zero); // the magnet WOULD swallow it (2.4 value units)…
      expect(roundTo(fromTrack(toTrack(v, range), range), 1)).toBe(v); // …so the key-up path reads the DOM track without it
    }
    const row = SOURCES["/src/inspector/SliderRow.tsx"];
    const keyUp = row.slice(row.indexOf("onKeyUp="), row.indexOf("aria-label={p.label}"));
    expect(keyUp).toContain("fromTrack(");
    expect(keyUp).not.toContain("valueFromTrack(");
    expect(row).toContain('if (draft.trim() === "") return;');
  });
});

describe("gradeEdit", () => {
  it("patchAt / hslPatch build patches AdjustPatchSchema accepts for EVERY schema path, withPatch previews them, the touched flags light the resets", () => {
    expect(patchAt("color.temp", 20)).toEqual({ color: { temp: 20 } });
    expect(hslPatch("blue", "saturation", -40)).toEqual({ hsl: { ranges: { blue: { saturation: -40 } } } });
    expect(AdjustPatchSchema.safeParse(hslPatch("blue", "saturation", -40)).success).toBe(true);
    for (const m of PARAMS) expect(AdjustPatchSchema.safeParse(patchAt(m.path, m.max)).success, m.path).toBe(true);
    expect(PARAMS.length).toBe(16); // 3 colour + 7 lightness + 6 effects (ref-03 + the feather, 2026-10-11)
    expect(() => patchAt("temp", 1)).toThrow();
    const g = withPatch(defaultAdjust(), patchAt("color.temp", 20));
    expect(g.color.temp).toBe(20);
    expect(groupTouched(g, "color")).toBe(true);
    expect(groupTouched(g, "lightness")).toBe(false);
    expect(rangeTouched(withPatch(g, hslPatch("red", "hue", 3)), "red")).toBe(true);
    expect(rangeTouched(g, "red")).toBe(false);
    expect(HSL_PARAMS.map((p) => p.key)).toEqual(["hue", "saturation", "brightness"]);
    for (const p of HSL_PARAMS) expect([p.min, p.max, p.def]).toEqual([-100, 100, 0]);
  });
});

describe("eyedropper maths", () => {
  it("containRect letterboxes like object-fit: contain; sourcePoint maps a click to the source pixel and refuses the bands", () => {
    const box = { left: 100, top: 50, width: 480, height: 400 }; // 1920×1080 fits at ×0.25 → 480×270, bands of 65 above and below
    const r = containRect(box, 1920, 1080)!;
    expect([r.width, r.height, r.left, r.top, r.scale]).toEqual([480, 270, 100, 115, 0.25]);
    expect(sourcePoint(box, 1920, 1080, 100, 115)).toEqual([0, 0]);
    expect(sourcePoint(box, 1920, 1080, 300, 250)).toEqual([800, 540]);
    expect(sourcePoint(box, 1920, 1080, 579.99, 384.99)).toEqual([1919, 1079]);
    expect(sourcePoint(box, 1920, 1080, 300, 60)).toBeNull(); // the top band
    expect(sourcePoint(box, 1920, 1080, 300, 390)).toBeNull(); // the bottom band
    expect(containRect(box, 0, 0)).toBeNull();
  });

  it("hueOf + nearestRange: the nearest centre with wrap at 360°, ties to the earlier range, gray picks nothing", () => {
    const red = hueOf(255, 0, 0);
    expect(nearestRange(red.h, red.s)).toBe("red");
    expect(nearestRange(350, 1)).toBe("red"); // wraps
    expect(nearestRange(40, 1)).toBe("orange");
    expect(nearestRange(46, 1)).toBe("yellow");
    expect(nearestRange(200, 1)).toBe("teal");
    expect(nearestRange(255, 1)).toBe("blue"); // 15° from blue and purple alike — the earlier range wins
    expect(nearestRange(0, 0.02)).toBeNull();
    expect(hueOf(128, 128, 128)).toEqual({ h: 0, s: 0 });
    expect(hueOf(0, 0, 255).h).toBe(240);
  });
});

describe("the tabs in the source (schema first, I18, I19)", () => {
  it("Basic iterates PARAMS with no retyped range, HSL iterates RANGE_NAMES + HSL_PARAMS, commits are commands, inputs the live override, no store writes; the section header carries the bypass, copy, paste and reset; register.ts serves the real tabs", () => {
    const basic = SOURCES["/src/inspector/grade/BasicTab.tsx"];
    expect(basic).toContain("paramsOf(g.id)");
    expect(basic).not.toMatch(/min=\{-?\d/);
    expect(basic).toContain('run("adjust.set"');
    expect(basic).toContain('run("adjust.reset"');
    expect(basic).toContain("setLive(nodeId, { adjust:");
    expect(basic).not.toContain("canvasStore");
    const hsl = SOURCES["/src/inspector/grade/HslTab.tsx"];
    expect(hsl).toContain("RANGE_NAMES.map(");
    expect(hsl).toContain("HSL_PARAMS.map(");
    expect(hsl).not.toMatch(/min=\{-?\d/);
    expect(hsl).toContain('section: "hsl"');
    expect(hsl).toContain('group: "hsl"');
    expect(hsl).toContain("samplePixel(");
    expect(hsl).toContain("data-eyedropper"); // the button's own click disarms (review N7)
    expect(hsl).toContain('closest?.("[data-eyedropper]")');
    expect(hsl).not.toContain("canvasStore");
    const adjust = SOURCES["/src/inspector/sections/adjust.tsx"];
    expect(adjust).toContain("clearLive(nodeId), [nodeId])"); // an abandoned gesture never outlives the section (spec review)
    expect(adjust).toContain("isDefaultAdjust(grade)"); // reset-all lights exactly when something is stored
    expect(adjust).toContain('section: "adjust"');
    expect(adjust).toContain('run("adjust.copy"');
    expect(adjust).toContain('run("adjust.paste"');
    expect(adjust).toContain('run("adjust.reset"');
    const reg = SOURCES["/src/inspector/register.ts"];
    expect(reg).toContain("component: BasicTab");
    expect(reg).toContain("component: HslTab");
    expect(reg).not.toContain("Placeholder");
    expect(reg).toMatch(/id: "adjust"[^\n]*enableToggle: true/);
  });
});
