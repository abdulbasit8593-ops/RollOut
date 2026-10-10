/**
 * FP1-3 — the reference tests for the colour math (spec 3.2): identity in,
 * identity out; exposure is monotonic; -100 saturation grays a red; an HSL
 * red-range hue shift leaves pure blue alone; the LUT layout; the bake budget
 * (logged, never failed — CI machines vary).
 */
import { describe, expect, it } from "vitest";
import { LUT_SIZE, bakeLut, gradePixel, identityLut, lutToRgba8 } from "../src/media/grade/bake";
import { toExportFilterGraph } from "../src/media/grade/exportGraph";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

const grade = (patch: Parameters<typeof mergeAdjust>[1]) => mergeAdjust(defaultAdjust(), patch);
const maxErr = (a: Float32Array, b: Float32Array) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

describe("bakeLut / gradePixel", () => {
  it("identity params → the identity LUT (max error < 1e-6); a bypassed grade too", () => {
    const lut = bakeLut(defaultAdjust());
    expect(lut.length).toBe(LUT_SIZE ** 3 * 3);
    expect(maxErr(lut, identityLut())).toBeLessThan(1e-6);
    expect(maxErr(bakeLut(grade({ enabled: false, color: { temp: 80 }, lightness: { exposure: 100 } })), identityLut())).toBeLessThan(1e-6);
  });

  it("the layout: red varies fastest; the corners are black and white", () => {
    const lut = identityLut();
    expect([lut[0], lut[1], lut[2]]).toEqual([0, 0, 0]);
    expect([lut[3], lut[4], lut[5]]).toEqual([1 / (LUT_SIZE - 1), 0, 0]); // the second sample is one red step
    const last = (LUT_SIZE ** 3 - 1) * 3;
    expect([lut[last], lut[last + 1], lut[last + 2]]).toEqual([1, 1, 1]);
  });

  it("exposure +100 is monotonic and brightens; exposure -100 darkens", () => {
    const up = grade({ lightness: { exposure: 100 } });
    let prev = -1;
    for (let i = 0; i <= 20; i++) {
      const v = i / 20;
      const [r] = gradePixel([v, v, v], up);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
    expect(gradePixel([0.25, 0.25, 0.25], up)[0]).toBeGreaterThan(0.25);
    expect(gradePixel([0.25, 0.25, 0.25], grade({ lightness: { exposure: -100 } }))[0]).toBeLessThan(0.25);
  });

  it("saturation -100 yields gray for a red input; +100 pushes it further from gray; contrast pivots on middle gray", () => {
    const [r, g, b] = gradePixel([0.9, 0.1, 0.1], grade({ color: { saturation: -100 } }));
    expect(Math.abs(r - g)).toBeLessThan(1e-6);
    expect(Math.abs(g - b)).toBeLessThan(1e-6);
    const [r2, g2] = gradePixel([0.6, 0.3, 0.3], grade({ color: { saturation: 100 } }));
    expect(r2 - g2).toBeGreaterThan(0.6 - 0.3);
    expect(gradePixel([0.5, 0.5, 0.5], grade({ lightness: { contrast: 100 } }))[0]).toBeCloseTo(0.5, 6); // the pivot stays
    expect(gradePixel([0.7, 0.7, 0.7], grade({ lightness: { contrast: 100 } }))[0]).toBeGreaterThan(0.7);
  });

  it("temp warms (more red, less blue) and tint pushes green/magenta", () => {
    const warm = gradePixel([0.5, 0.5, 0.5], grade({ color: { temp: 100 } }));
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const cool = gradePixel([0.5, 0.5, 0.5], grade({ color: { temp: -100 } }));
    expect(cool[2]).toBeGreaterThan(cool[0]);
    const magenta = gradePixel([0.5, 0.5, 0.5], grade({ color: { tint: 100 } }));
    expect(magenta[1]).toBeLessThan(magenta[0]);
  });

  it("the HSL red-range hue shift leaves pure blue unchanged and moves red; a bypassed HSL does nothing", () => {
    const shift = grade({ hsl: { enabled: true, ranges: { red: { hue: 100 } } } });
    const blue = gradePixel([0, 0, 1], shift);
    expect(blue[0]).toBeCloseTo(0, 6);
    expect(blue[1]).toBeCloseTo(0, 6);
    expect(blue[2]).toBeCloseTo(1, 6);
    const red = gradePixel([1, 0, 0], shift);
    expect(red[1]).toBeGreaterThan(0.1); // rotated toward orange/yellow: green rises
    const off = grade({ hsl: { enabled: false, ranges: { red: { hue: 100 } } } });
    expect(gradePixel([1, 0, 0], off)).toEqual([1, 0, 0]);
    // a gray pixel has no hue — HSL never touches it
    expect(gradePixel([0.4, 0.4, 0.4], grade({ hsl: { enabled: true, ranges: { blue: { saturation: 100, brightness: 100 } } } }))[0]).toBeCloseTo(0.4, 6);
  });

  it("fade lifts black toward gray; shadow lifts a dark pixel more than a bright one; every output stays in 0…1", () => {
    expect(gradePixel([0, 0, 0], grade({ effects: { fade: 100 } }))[0]).toBeCloseTo(0.25, 6);
    const lift = grade({ lightness: { shadow: 100 } });
    expect(gradePixel([0.1, 0.1, 0.1], lift)[0] - 0.1).toBeGreaterThan(gradePixel([0.9, 0.9, 0.9], lift)[0] - 0.9);
    const wild = grade({ lightness: { exposure: 100, contrast: 100, whites: 100 }, color: { saturation: 100 } });
    for (const v of gradePixel([0.9, 0.2, 0.7], wild)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it("lutToRgba8 quantizes with alpha 255; the export graph carries the LUT and only the spatial passes in play", () => {
    const rgba = lutToRgba8(identityLut());
    expect(rgba.length).toBe(LUT_SIZE ** 3 * 4);
    expect([rgba[0], rgba[1], rgba[2], rgba[3]]).toEqual([0, 0, 0, 255]);
    expect(rgba[rgba.length - 1]).toBe(255);
    const g = toExportFilterGraph(grade({ effects: { sharpen: 50, vignette: -40 }, color: { temp: 20 } }));
    expect(g.lutSize).toBe(LUT_SIZE);
    expect(g.lutOrder).toBe("r-fastest");
    expect(g.lut.length).toBe(LUT_SIZE ** 3 * 3);
    expect(g.spatial.map((s) => s.source)).toEqual(["sharpen", "vignette"]);
    expect(g.spatial[0].args).toMatch(/luma_amount=0\.750/);
    expect(g.spatial[1].args).toMatch(/mode=backward/);
    expect(toExportFilterGraph(defaultAdjust()).spatial).toEqual([]);
    // the feather: an alpha border through geq, its band a fraction of the short side (near-identical to the shader's eased ramp)
    const f = toExportFilterGraph(grade({ effects: { feather: 40 } }));
    expect(f.spatial.map((s) => [s.filter, s.source, s.amount])).toEqual([["geq", "feather", 40]]);
    expect(f.spatial[0].args).toContain("format=rgba,geq=a=");
    expect(f.spatial[0].args).toContain("0.1000*min(W,H)");
  });

  it("bake budget: a full 33³ bake with HSL on — logged, never failed", () => {
    const heavy = grade({ color: { temp: 30, saturation: 20 }, lightness: { exposure: 10, contrast: 15, highlight: -20, shadow: 25, brilliance: 30 }, effects: { fade: 10 }, hsl: { enabled: true, ranges: { red: { hue: 20 }, blue: { saturation: -30 } } } });
    const t0 = performance.now();
    bakeLut(heavy);
    const ms = performance.now() - t0;
    console.log(`bakeLut(33³, HSL on): ${ms.toFixed(1)} ms (budget 5 ms — log only)`);
    expect(ms).toBeLessThan(1000); // a sanity ceiling, not the budget
  });
});
