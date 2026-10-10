/**
 * FP1-2 foundations: the trim/speed schemas (the single source of truth for
 * the Inspector, the commands and the agent docs), displayName() — the ONE
 * derived-name function every surface calls — and the two little formatters.
 */
import { describe, expect, it } from "vitest";
import { MIN_TRIM_SPAN, SPEED_MAX, SPEED_MIN, SpeedSchema, TrimSchema, clipDuration, effectiveSpeed, effectiveTrim, isDefaultSpeed, isWholeClip } from "../src/media/editSchema";
import { displayName } from "../src/canvas/displayName";
import { mediaTypeOf } from "../src/kernel/registry/inspectorSections";
import { fmtTime, formatBytes } from "../src/inspector/format";
import { liveEditOf, useLiveEdit } from "../src/inspector/liveEdit";
import { createPlayClock, type ClockEvent } from "../src/kernel/media/playClock";
import type { NodeLike } from "../src/kernel/registry/nodeTypes";

describe("TrimSchema / SpeedSchema (schema first)", () => {
  it("speed accepts 0.1…8 and refuses outside (NaN and Infinity included); every field carries a description", () => {
    expect(SpeedSchema.safeParse(1).success).toBe(true);
    expect(SpeedSchema.safeParse(SPEED_MIN).success).toBe(true);
    expect(SpeedSchema.safeParse(SPEED_MAX).success).toBe(true);
    expect(SpeedSchema.safeParse(0).success).toBe(false);
    expect(SpeedSchema.safeParse(8.01).success).toBe(false);
    expect(SpeedSchema.safeParse(Number.NaN).success).toBe(false);
    expect(SpeedSchema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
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

  it("effectiveTrim clamps a stored window into the known duration (a passed one wins over the data's) and answers the whole clip when nothing is stored", () => {
    expect(effectiveTrim({})).toEqual({ inSec: 0, outSec: Number.POSITIVE_INFINITY });
    expect(effectiveTrim({ durationSec: 8 })).toEqual({ inSec: 0, outSec: 8 });
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 20 }, durationSec: 8 })).toEqual({ inSec: 1, outSec: 8 }); // out clamped to the real length
    expect(effectiveTrim({ trim: { inSec: 7.99, outSec: 20 }, durationSec: 8 }).inSec).toBeCloseTo(8 - MIN_TRIM_SPAN); // in never crosses out
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 4 }, mediaDurationSec: 8.04, durationSec: 8 })).toEqual({ inSec: 1, outSec: 4 });
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 4 }, mediaDurationSec: 3.5, durationSec: 8 })).toEqual({ inSec: 1, outSec: 3.5 }); // the REAL length is shorter than requested
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 4 }, durationSec: 8 }, 3)).toEqual({ inSec: 1, outSec: 3 }); // the caller's known duration wins
    expect(effectiveTrim({ trim: { inSec: 1, outSec: 4 } }, null)).toEqual({ inSec: 1, outSec: 4 }); // nothing known: verbatim
  });

  it("clipDuration prefers the REAL length over the requested one and ignores a stamped 0; speed helpers", () => {
    expect(clipDuration({ durationSec: 8, mediaDurationSec: 8.04 })).toBe(8.04);
    expect(clipDuration({ durationSec: 8 })).toBe(8);
    expect(clipDuration({ durationSec: 8, mediaDurationSec: 0 })).toBe(8); // a broken decode never wins
    expect(clipDuration({ durationSec: 0 })).toBeNull();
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

  it("data.name wins for every type; a generator derives from its prompt (8 words + ellipsis); an empty one is Untitled + muted; an alias-typed node behaves like its canonical type", () => {
    expect(displayName(n("g", "flow.imageGen", { prompt: "a red fox", name: "Hero" }))).toEqual({ text: "Hero", derived: false });
    expect(displayName(n("g", "flow.imageGen", { prompt: "one two three four five six seven eight nine ten" }))).toEqual({ text: "one two three four five six seven eight…", derived: true });
    expect(displayName(n("g", "flow.videoGen", { prompt: "  a calm sea  " }))).toEqual({ text: "a calm sea", derived: true });
    expect(displayName(n("g", "flow.imageGen", { prompt: "" }))).toEqual({ text: "Untitled image generator", derived: true });
    expect(displayName(n("g", "flow.videoGen", {}))).toEqual({ text: "Untitled video generator", derived: true });
    expect(displayName(n("g", "imageGen", { prompt: "a red fox" }))).toEqual({ text: "a red fox", derived: true }); // the v6 alias as a NODE type
    expect(mediaTypeOf(n("g", "imageGen", {}))).toBeNull();
  });

  it("a result card without a name reads its parent generator's display name · seq; with a name the name wins", () => {
    const gen = n("g", "flow.videoGen", { prompt: "a calm sea" });
    const lookup = (id: string) => (id === "g" ? gen : undefined);
    expect(displayName(n("r", "genVideo", { genId: "g", seq: 3 }), lookup)).toEqual({ text: "a calm sea · 3", derived: true });
    expect(displayName(n("r", "genVideo", { genId: "g" }), lookup)).toEqual({ text: "a calm sea", derived: true });
    expect(displayName(n("r", "genImage", { genId: "missing", seq: 1 }), lookup)).toEqual({ text: "Result · 1", derived: true }); // no parent on this canvas
    expect(displayName(n("r", "genImage", { genId: "g", seq: 1, name: "a calm sea" }), lookup)).toEqual({ text: "a calm sea", derived: false });
    // a corrupt chain (a card naming a card, or itself) resolves one hop and stops — never a stack overflow
    const cardA = n("a", "genImage", { genId: "b", seq: 1 });
    const cardB = n("b", "genImage", { genId: "a", seq: 2 });
    const cyclic = (id: string) => (id === "a" ? cardA : id === "b" ? cardB : undefined);
    expect(displayName(cardA, cyclic)).toEqual({ text: "Result · 2 · 1", derived: true });
    expect(displayName(n("s", "genImage", { genId: "s", seq: 4 }), (id) => (id === "s" ? n("s", "genImage", { genId: "s", seq: 4 }) : undefined))).toEqual({ text: "Result · 4", derived: true });
  });

  it("an asset is its file name, a note its first non-empty line, an unknown type its type id — never blank", () => {
    expect(displayName(n("a", "asset", { name: "clip.mp4", kind: "video" }))).toEqual({ text: "clip.mp4", derived: false });
    expect(displayName(n("a", "asset", { kind: "video" }))).toEqual({ text: "Media card", derived: true }); // the manifest's human name
    expect(displayName(n("t", "text", { text: "\n\n  First line  \nsecond" }))).toEqual({ text: "First line", derived: true });
    expect(displayName(n("t", "text", { text: "" }))).toEqual({ text: "Untitled text", derived: true });
    expect(displayName(n("x", "weather.forecast", { temp: 3 }))).toEqual({ text: "weather.forecast", derived: true });
    expect(displayName(n("x", "genImage", { name: "   " }))).toEqual({ text: "Result", derived: true }); // whitespace is not a name
  });
});

describe("the formatters and the live-edit stores", () => {
  it("fmtTime is m:ss.ss and never shows nonsense; formatBytes picks the unit", () => {
    expect(fmtTime(0)).toBe("0:00.00");
    expect(fmtTime(59.9)).toBe("0:59.90");
    expect(fmtTime(60)).toBe("1:00.00");
    expect(fmtTime(3661.5)).toBe("61:01.50");
    expect(fmtTime(-2)).toBe("0:00.00");
    expect(fmtTime(Number.POSITIVE_INFINITY)).toBe("0:00.00");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1e9)).toBe("954 MB");
    expect(formatBytes(-1)).toBe("—");
  });

  it("liveEditOf answers only the node in flight; a seek request on the Inspector clock is an event (the same second can be asked twice) that never moves the playhead by itself", () => {
    useLiveEdit.getState().clearLive();
    expect(liveEditOf("v")).toBeNull();
    useLiveEdit.getState().setLive("v", { speed: 2 });
    expect(liveEditOf("v")).toEqual({ nodeId: "v", speed: 2 });
    expect(liveEditOf("w")).toBeNull();
    useLiveEdit.getState().setLive("v", { trim: { inSec: 1, outSec: 2 } });
    expect(liveEditOf("v")).toEqual({ nodeId: "v", speed: 2, trim: { inSec: 1, outSec: 2 } }); // merges for the same node
    useLiveEdit.getState().clearLive("w"); // another node's clear is a no-op
    expect(liveEditOf("v")).not.toBeNull();
    useLiveEdit.getState().clearLive("v");
    expect(liveEditOf("v")).toBeNull();
    const clock = createPlayClock("inspector");
    clock.drive("mediaview:canvas.inspector", "v").publish(1.2);
    const asks: ClockEvent[] = [];
    clock.on((e) => void (e.type === "seekRequest" && asks.push(e)));
    clock.requestSeek(3, "library");
    clock.requestSeek(3, "library");
    expect(asks).toHaveLength(2); // the same second, a new request
    expect(clock.get().t).toBe(1.2); // only the driving video moves the playhead
  });
});
