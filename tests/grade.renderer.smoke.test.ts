/**
 * FP1-3 — the renderer's DOM-free parts, pinned in Node: the drawing-buffer
 * fit, the LUT LRU (bake once per hash, eight entries), the stats plumbing
 * into the media service (the Processes card's line and I17's context count),
 * the shader contract (a 3D LUT with the half-texel offset; the five spatial
 * knobs), and the headless answer of getGradeRenderer(). The GL path itself
 * runs only where WebGL2 exists (skipped here, with the reason in its title).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createMediaService } from "../src/kernel/media/mediaService";
import { LUT_SIZE } from "../src/media/grade/bake";
import { gradeStats, noteBake, noteContextCreated, noteFrame, resetGradeStats, setGradedPosters } from "../src/media/grade/gradeStats";
import { LUT_CACHE_MAX, clearLutCache, getLut, lutBakeCount, lutCacheSize } from "../src/media/grade/lutCache";
import { MAX_EDGE, fitSize, getGradeRenderer, sourceSize } from "../src/media/grade/renderer";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";
import { FRAG_LUT, FRAG_SPATIAL, VERT } from "../src/media/grade/shaders";

const hasWebGL2 = typeof document !== "undefined" && !!document.createElement("canvas").getContext?.("webgl2");

beforeEach(() => {
  clearLutCache();
  resetGradeStats();
});

describe("fitSize / sourceSize", () => {
  it("scales the longest edge down to MAX_EDGE, never up, keeps the aspect, and answers 0 × 0 for nothing", () => {
    expect(fitSize(3840, 2160)).toEqual([MAX_EDGE, 1080]);
    expect(fitSize(1080, 1920)).toEqual([1080, 1920]);
    expect(fitSize(640, 360)).toEqual([640, 360]);
    expect(fitSize(0, 0)).toEqual([0, 0]);
    expect(fitSize(4000, 10, 100)).toEqual([100, 1]); // never a 0 edge for a real source
    expect(sourceSize({ width: 12, height: 7 } as ImageBitmap)).toEqual([12, 7]);
  });
});

describe("the LUT LRU", () => {
  it("bakes once per grade hash, answers repeats from memory, and evicts the least recently used past eight", () => {
    const base = defaultAdjust();
    const a = getLut(mergeAdjust(base, { color: { temp: 10 } }));
    expect(a.cached).toBe(false);
    expect(a.data.length).toBe(LUT_SIZE * LUT_SIZE * LUT_SIZE * 4);
    expect(a.data[3]).toBe(255); // RGBA8, opaque
    const again = getLut(mergeAdjust(base, { color: { temp: 10 } }));
    expect(again.cached).toBe(true);
    expect(again.data).toBe(a.data);
    expect(lutBakeCount()).toBe(1);
    expect(gradeStats().bakeMs).toBeGreaterThanOrEqual(0); // the last bake was logged
    for (let i = 1; i <= LUT_CACHE_MAX; i++) getLut(mergeAdjust(base, { lightness: { exposure: i } }));
    expect(lutCacheSize()).toBe(LUT_CACHE_MAX);
    expect(getLut(mergeAdjust(base, { color: { temp: 10 } })).cached).toBe(false); // the first one fell out
    expect(getLut(mergeAdjust(base, { lightness: { exposure: LUT_CACHE_MAX } })).cached).toBe(true); // the newest stayed
  });
});

describe("stats plumbing", () => {
  it("the media service reports the grade budgets from the injected provider and zeros when unwired", () => {
    const bare = createMediaService().stats();
    expect(bare).toMatchObject({ gradeBakeMs: 0, gradeFrameMs: 0, gradedPosters: 0, gradeContexts: 0 });
    noteBake(4.2);
    noteFrame(3);
    noteFrame(1); // a moving average, not the last value
    setGradedPosters(12);
    noteContextCreated();
    const wired = createMediaService({ gradeStats }).stats();
    expect(wired.gradeBakeMs).toBe(4.2);
    expect(wired.gradeFrameMs).toBeGreaterThan(1);
    expect(wired.gradeFrameMs).toBeLessThan(3);
    expect(wired.gradedPosters).toBe(12);
    expect(wired.gradeContexts).toBe(1); // I17's instrument
  });
});

describe("the shader contract", () => {
  it("the LUT pass samples a 3D texture with the half-texel offset; the spatial pass carries the five knobs and writes straight alpha; #version leads each source", () => {
    for (const src of [VERT, FRAG_LUT, FRAG_SPATIAL]) expect(src.startsWith("#version 300 es\n")).toBe(true);
    expect(FRAG_LUT).toContain("uniform sampler3D u_lut");
    expect(FRAG_LUT).toContain("precision highp sampler3D");
    expect(FRAG_LUT).toContain("rgb * ((u_lutSize - 1.0) / u_lutSize) + 0.5 / u_lutSize");
    for (const u of ["u_sharpen", "u_clarity", "u_vignette", "u_particles", "u_feather", "u_texel", "u_seed"]) expect(FRAG_SPATIAL).toContain(`uniform ${u === "u_texel" ? "vec2" : "float"} ${u}`);
    expect(FRAG_SPATIAL).toContain("o_color = vec4(clamp(res, 0.0, 1.0), alpha);"); // the feather's transparency rides the alpha channel
    expect(VERT).toContain("gl_VertexID"); // no vertex buffers — one quad from the vertex id
  });
});

const HOOK_SRC = import.meta.glob("/src/media/grade/useGradeOverlay.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the overlay hook in the source", () => {
  it("keeps the parked canvas invisible until the first draw of THIS source (review R1), coalesces bakes per frame, and reports a lost context as lost, not missing", () => {
    const src = HOOK_SRC["/src/media/grade/useGradeOverlay.ts"];
    expect(src).toContain('r.canvas.style.visibility = "hidden"');
    expect(src).toContain('if (r.draw(el, w, h)) {\n        r.canvas.style.visibility = "visible";\n        showElement(false);'); // and the element under it hides (the feather's transparent edge must not show the raw frame)
    expect(src).toContain("requestAnimationFrame(() => {"); // one bake + paint per frame during a drag
    expect(src).toContain('setState(r.available ? "on" : "lost")');
  });
});

describe("headless", () => {
  it("getGradeRenderer() is null in Node (no document) and never throws — the preview shows the notice instead", () => {
    if (hasWebGL2) return;
    expect(getGradeRenderer()).toBeNull();
    expect(getGradeRenderer()).toBeNull(); // decided once
  });

  it.skipIf(!hasWebGL2)("with WebGL2 (skipped headless — needs a real GPU context): one context, a graded frame differs from the source, an identity grade does not", () => {
    const r = getGradeRenderer()!;
    expect(r.available).toBe(true);
    const c = document.createElement("canvas");
    c.width = 8;
    c.height = 8;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "rgb(200, 40, 40)";
    ctx.fillRect(0, 0, 8, 8);
    const same = r.renderToImageData(c, defaultAdjust(), 8, 8)!;
    expect(Math.abs(same.data[0] - 200)).toBeLessThanOrEqual(2);
    const gray = r.renderToImageData(c, mergeAdjust(defaultAdjust(), { color: { saturation: -100 } }), 8, 8)!;
    expect(Math.abs(gray.data[0] - gray.data[1])).toBeLessThanOrEqual(3);
    expect(gradeStats().contexts).toBe(1);
  });
});
