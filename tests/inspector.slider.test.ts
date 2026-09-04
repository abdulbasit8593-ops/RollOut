/**
 * FP1-2 follow-up (the user's smoke): the slider's pure math — the linear and
 * LOG track mappings, magnetic snapping, step rounding, the zoom-around-the-
 * cursor and follow-the-playhead arithmetic of the trim range — and the
 * keymap rule that a slider / checkbox / button is NOT "typing" (Ctrl+Z after
 * a drag used to die in the focused range input).
 */
import { describe, expect, it } from "vitest";
import { TRACK_MAX, decimalsOf, followScrollLeft, fromTrack, roundTo, snapTrack, toTrack, zoomScrollLeft } from "../src/inspector/sliderMath";
import { isEditableTarget } from "../src/shortcuts/keymap";
import { SPEED_MAX, SPEED_MIN, SPEED_PRESETS } from "../src/media/editSchema";

describe("toTrack / fromTrack", () => {
  it("linear maps the ends and the middle; values round-trip; out-of-range clamps", () => {
    const r = { min: -100, max: 100 };
    expect(toTrack(-100, r)).toBe(0);
    expect(toTrack(0, r)).toBe(TRACK_MAX / 2);
    expect(toTrack(100, r)).toBe(TRACK_MAX);
    expect(fromTrack(toTrack(37, r), r)).toBeCloseTo(37, 9);
    expect(toTrack(250, r)).toBe(TRACK_MAX);
    expect(fromTrack(-50, r)).toBe(-100);
  });

  it("log spaces the speed presets evenly: 0.5× · 1× · 2× · 4× are one octave apart on the track", () => {
    const r = { min: SPEED_MIN, max: SPEED_MAX, scale: "log" as const };
    const t = SPEED_PRESETS.map((s) => toTrack(s, r));
    const gaps = [t[1] - t[0], t[2] - t[1], t[3] - t[2]];
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1e-9);
    expect(toTrack(SPEED_MIN, r)).toBe(0);
    expect(toTrack(SPEED_MAX, r)).toBeCloseTo(TRACK_MAX, 9);
    expect(fromTrack(toTrack(1, r), r)).toBeCloseTo(1, 9);
    expect(toTrack(1, r)).toBeGreaterThan(TRACK_MAX * 0.5); // 1× sits past the middle, not at 11% like a linear track
  });
});

describe("snapTrack / roundTo / decimalsOf", () => {
  it("snaps to the nearest point within reach, else leaves the value; rounding follows the step's decimals", () => {
    const snaps = [200, 500, 800];
    expect(snapTrack(505, snaps, 12)).toBe(500);
    expect(snapTrack(495, snaps, 12)).toBe(500);
    expect(snapTrack(520, snaps, 12)).toBe(520); // out of reach
    expect(snapTrack(650, [], 12)).toBe(650);
    expect(snapTrack(506, [500, 512], 12)).toBe(500); // the NEAREST wins
    expect(roundTo(0.1 + 0.2, 0.1)).toBe(0.3);
    expect(roundTo(2.04, 0.05)).toBe(2.05);
    expect(roundTo(7, 5)).toBe(5);
    expect(decimalsOf(1)).toBe(0);
    expect(decimalsOf(0.1)).toBe(1);
    expect(decimalsOf(0.25)).toBe(2);
    expect(decimalsOf(0.05)).toBe(2);
  });
});

describe("zoomScrollLeft / followScrollLeft", () => {
  it("zooming keeps the time under the cursor under the cursor; the scroll never leaves the strip", () => {
    // a 400px view, zoom 1 → 2, cursor at 100px: the point at 25% must stay at x=100 → scrollLeft 100
    expect(zoomScrollLeft(0, 400, 100, 1, 2)).toBe(100);
    // zoom 2 → 4 with scrollLeft 100, cursor 100: the point at (100+100)/800 = 25% → 0.25*1600 - 100 = 300
    expect(zoomScrollLeft(100, 400, 100, 2, 4)).toBe(300);
    // zooming out clamps to the strip's end
    expect(zoomScrollLeft(1100, 400, 380, 4, 1)).toBe(0);
    expect(zoomScrollLeft(1200, 400, 0, 4, 2)).toBeLessThanOrEqual(400);
  });

  it("the playhead is followed only when it leaves the view, with some lead room", () => {
    expect(followScrollLeft(200, 400, 350)).toBe(200); // visible: untouched
    expect(followScrollLeft(200, 400, 700)).toBe(700 - 120); // ahead: scroll so it sits at 30% of the view
    expect(followScrollLeft(500, 400, 100)).toBe(0); // behind: never below 0
  });
});

describe("isEditableTarget", () => {
  const ev = (target: unknown) => ({ target }) as unknown as Event;
  it("text inputs, textareas, selects and contenteditable are typing; a range/checkbox/radio/button input, a button and a div are not", () => {
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "text" }))).toBe(true);
    expect(isEditableTarget(ev({ tagName: "INPUT" }))).toBe(true); // no type = text
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "number" }))).toBe(true);
    expect(isEditableTarget(ev({ tagName: "TEXTAREA" }))).toBe(true);
    expect(isEditableTarget(ev({ tagName: "SELECT" }))).toBe(true);
    expect(isEditableTarget(ev({ tagName: "DIV", isContentEditable: true }))).toBe(true);
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "range" }))).toBe(false); // the slider keeps Ctrl+Z alive
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "checkbox" }))).toBe(false);
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "radio" }))).toBe(false);
    expect(isEditableTarget(ev({ tagName: "INPUT", type: "button" }))).toBe(false);
    expect(isEditableTarget(ev({ tagName: "BUTTON" }))).toBe(false);
    expect(isEditableTarget(ev({ tagName: "DIV" }))).toBe(false);
    expect(isEditableTarget(ev(null))).toBe(false);
  });
});
