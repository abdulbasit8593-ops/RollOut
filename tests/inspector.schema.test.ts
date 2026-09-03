/**
 * FP1-2 foundations: the trim/speed schemas (the single source of truth for
 * the Inspector, the commands and the agent docs) and displayName(), the ONE
 * derived-name function every surface calls.
 */
import { describe, expect, it } from "vitest";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SpeedSchema, TrimSchema, clipDuration, effectiveSpeed, effectiveTrim, isDefaultSpeed, isWholeClip } from "../src/media/editSchema";
import { displayName } from "../src/canvas/displayName";
import type { NodeLike } from "../src/kernel/registry/nodeTypes";

describe("TrimSchema / SpeedSchema (schema first)", () => {
  it("speed accepts 0.1…8 and refuses outside; every field carries a description", () => {
    expect(SpeedSchema.safeParse(1).success).toBe(true);
    expect(SpeedSchema.safeParse(SPEED_MIN).success).toBe(true);
    expect(SpeedSchema.safeParse(SPEED_MAX).success).toBe(true);
    expect(SpeedSchema.safeParse(0).success).toBe(false);
    expect(SpeedSchema.safeParse(8.01).success).toBe(false);
    expect(SpeedSchema.description).toMatch(/0\.1/);
    expect(TrimSchema.description).toMatch(/whole clip/);
  });

  it("trim needs 0 ≤ inSec and outSec at least the minimum span later", () => {
    expect(TrimSchema.safeParse({ inSec: 0, outSec: 2 }).success).toBe(true);
    expect(TrimSchema.safeParse({ inSec: -1, outSec: 2 }).success).toBe(false);
    expect(TrimSchema.safeParse({ inSec: 2, outSec: 2 }).success).toBe(false);
    expect(TrimSchema.safeParse({ inSec: 1, outSec: 1 + MIN_TRIM_SPAN }).success).toBe(true);
    expect(TrimSchema.safeParse({ inSec: 3, outSec: 1 }).success).toBe(false);
  });

  it("effectiveTrim clamps a stored window into the known duration and answers the whole clip when nothing is stored", () => {
    expect(effectiveTrim({})).toEqual({ inSec: 0, outSec: Number.POSITIVE_INFINITY });
    expect(effectiveTrim({ durationSec: 8 })).toEqual({ inSec: 0, outSec: 8 });
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 20 }, durationSec: 8 })).toEqual({ inSec: 1, outSec: 8 }); // out clamped to the real length
    expect(effectiveTrim({ trim: { inSec: 7.99, outSec: 20 }, durationSec: 8 }).inSec).toBeCloseTo(8 - MIN_TRIM_SPAN); // in never crosses out
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 4 }, mediaDurationSec: 8.04, durationSec: 8 })).toEqual({ inSec: 1, outSec: 4 });
  });

  it("clipDuration prefers the REAL length over the requested one; speed helpers", () => {
    expect(clipDuration({ durationSec: 8, mediaDurationSec: 8.04 })).toBe(8.04);
    expect(clipDuration({ durationSec: 8 })).toBe(8);
    expect(clipDuration({})).toBeNull();
    expect(isWholeClip({ inSec: 0, outSec: 8 }, 8)).toBe(true);
    expect(isWholeClip({ inSec: 0.5, outSec: 8 }, 8)).toBe(false);
    expect(effectiveSpeed({})).toBe(1);
    expect(effectiveSpeed({ speed: 2 })).toBe(2);
    expect(isDefaultSpeed(undefined)).toBe(true);
    expect(isDefaultSpeed(1.5)).toBe(false);
  });
});

describe("displayName — the one derived name", () => {
  const n = (id: string, type: string, data: Record<string, unknown>): NodeLike => ({ id, type, data });

  it("data.name wins for every type; a generator derives from its prompt (8 words + ellipsis); an empty one is Untitled + muted", () => {
    expect(displayName(n("g", "flow.imageGen", { prompt: "a red fox", name: "Hero" }))).toEqual({ text: "Hero", derived: false });
    expect(displayName(n("g", "flow.imageGen", { prompt: "one two three four five six seven eight nine ten" }))).toEqual({ text: "one two three four five six seven eight…", derived: true });
    expect(displayName(n("g", "flow.videoGen", { prompt: "  a calm sea  " }))).toEqual({ text: "a calm sea", derived: true });
    expect(displayName(n("g", "flow.imageGen", { prompt: "" }))).toEqual({ text: "Untitled image generator", derived: true });
    expect(displayName(n("g", "flow.videoGen", {}))).toEqual({ text: "Untitled video generator", derived: true });
  });

  it("a result card without a name reads its parent generator's display name · seq; with a name the name wins", () => {
    const gen = n("g", "flow.videoGen", { prompt: "a calm sea" });
    const lookup = (id: string) => (id === "g" ? gen : undefined);
    expect(displayName(n("r", "genVideo", { genId: "g", seq: 3 }), lookup)).toEqual({ text: "a calm sea · 3", derived: true });
    expect(displayName(n("r", "genVideo", { genId: "g" }), lookup)).toEqual({ text: "a calm sea", derived: true });
    expect(displayName(n("r", "genImage", { genId: "missing", seq: 1 }), lookup)).toEqual({ text: "Result · 1", derived: true }); // no parent on this canvas
    expect(displayName(n("r", "genImage", { genId: "g", seq: 1, name: "a calm sea" }), lookup)).toEqual({ text: "a calm sea", derived: false });
  });

  it("an asset is its file name, a note its first non-empty line, an unknown type its type id — never blank", () => {
    expect(displayName(n("a", "asset", { name: "clip.mp4", kind: "video" }))).toEqual({ text: "clip.mp4", derived: false });
    expect(displayName(n("a", "asset", { kind: "video" }))).toEqual({ text: "Media card", derived: true }); // the manifest's human name
    expect(displayName(n("t", "text", { text: "\n\n  First line  \nsecond" }))).toEqual({ text: "First line", derived: true });
    expect(displayName(n("t", "text", { text: "" }))).toEqual({ text: "Untitled note", derived: true });
    expect(displayName(n("x", "weather.forecast", { temp: 3 }))).toEqual({ text: "weather.forecast", derived: true });
    expect(displayName(n("x", "genImage", { name: "   " }))).toEqual({ text: "Result", derived: true }); // whitespace is not a name
  });
});
