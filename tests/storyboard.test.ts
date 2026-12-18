/**
 * The Storyboard tab's pure parts (the suite has no DOM): the rows — one per
 * slot, in script order, grouped by the playbook's groups, each carrying the
 * words, what is wanted and why, the references, every take and the checks
 * (FR-PLN-05); the ad to scale — a lane per hook and one Body lane, a bar per
 * timed slot as wide as its seconds, coloured by its state (FR-PLN-06); the
 * windowing and the element budget of a mounted row (NFR-PERF-03); and the
 * filter bar's counts, search and selection moves.
 */
import { afterEach, describe, expect, it } from "vitest";
import { MarkSchema, PlanSchema, TakeSchema, VerdictSchema, type Mark, type Plan, type Slot, type Take, type Verdict } from "../src/kernel/protocol/harness";
import { findPlaybook } from "../src/plugins/production/playbooks";
import { chipsOf, countsOf, flatRows, laneGradient, moveSlot, moveTake, rowElementEstimate, rowsOf, ROW_BUDGET, STATE_COLOR, stripOf } from "../src/plugins/production/ui/derive";
import { clearLive, liveSlotsOf, markLive, resetLiveSlots } from "../src/plugins/production/liveSlots";
import { activePlanId, setActivePlan } from "../src/plugins/production/planHistory";
import { openPlan } from "../src/plugins/production/ui/storyboardStore";
import { visibleRange } from "../src/plugins/production/ui/windowing";

const pb = findPlaybook("avatar-broll", 1)!;
const AT = 1_700_000_000_000;
const SECTIONS = [
  { id: "H1", label: "Hook 1", kind: "hook" as const },
  { id: "H2", label: "Hook 2", kind: "hook" as const },
  { id: "B", label: "Body", kind: "body" as const },
  { id: "CTA", label: "CTA", kind: "cta" as const },
];

function makePlan(slots: Partial<Slot>[], references: { id: string; name: string; role: string }[] = []): Plan {
  return PlanSchema.parse({
    schema: "plan/1",
    id: "plan_t",
    projectId: "proj_1",
    title: "Test ad",
    category: pb.category,
    playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
    source: { kind: "new", at: AT },
    script: { source: "brief.txt", firstLine: "Every evening starts the same way.", confirmedAt: AT, sections: SECTIONS, lines: [] },
    references,
    slots,
    gates: { brief: { state: "passed", at: AT } },
    createdAt: AT,
    updatedAt: AT,
  });
}

const take = (slotId: string, part: Take["part"], n: number, extra: Partial<Take> = {}): Take =>
  TakeSchema.parse({
    id: `tk_${slotId}_${part}_${n}`,
    planId: "plan_t",
    slotId,
    part,
    n,
    kind: part === "frame" || part === "image" ? "image" : "video",
    status: "arrived",
    handle: { src: "file", path: `c:/takes/${slotId}-${part}-${n}.bin` },
    source: "provider",
    createdAt: AT + n,
    ...extra,
  });
let markSeq = 0;
const mark = (slotId: string, part: Mark["part"], kind: Mark["kind"], at: number, extra: Partial<Mark> = {}): Mark =>
  MarkSchema.parse({ id: `mk_${++markSeq}`, planId: "plan_t", slotId, part, kind, by: "person", at, ...extra });
const verdict = (takeId: string, checkId: string, answer: Verdict["answer"]): Verdict =>
  VerdictSchema.parse({ id: `vd_${takeId}_${checkId}`, planId: "plan_t", takeId, checkId, checkVersion: 1, answer, summary: `${checkId}: ${answer}`, at: AT + 100 });

// a synthetic avatar + b-roll ad (a desk lamp): two sheets, three avatar lines, three b-rolls, one kept upload — deliberately NOT in script order
const SLOTS: Partial<Slot>[] = [
  { id: "S-CAST1", section: "cast", kind: "sheet", order: 0, words: "The host" },
  { id: "S-CAST2", section: "cast", kind: "sheet", order: 1, words: "The lamp" },
  { id: "B-L01", section: "B", kind: "line", order: 2, words: "The lamp warms the whole room.", seconds: 4 },
  { id: "H1-L01", section: "H1", kind: "line", order: 3, words: "Every evening starts the same way", start: 0, seconds: 3 },
  { id: "H2-L01", section: "H2", kind: "line", order: 4, words: "Here is a small idea", seconds: 2.5 },
  {
    id: "B-041",
    section: "B",
    kind: "broll",
    order: 5,
    words: "the lamp warms the whole room",
    idea: "Close on the lamp, the switch clicking on",
    why: "The words name the lamp",
    motion: "move",
    start: 0,
    seconds: 2.5,
    product: true,
    refs: [
      { refId: "product", role: "product" },
      { refId: "host", role: "cast" },
    ],
    prompts: { frame: "A close shot of the desk", video: "The switch clicks once" },
  },
  { id: "H1-B01", section: "H1", kind: "broll", order: 6, words: "every evening", seconds: 1.5 },
  { id: "CTA-B01", section: "CTA", kind: "broll", order: 7, words: "tap the link" },
  { id: "A-1", section: "assets", kind: "asset", order: 8, words: "an upload" },
];
const REFS = [
  { id: "product", name: "Desk lamp", role: "product" },
  { id: "host", name: "Host", role: "cast" },
];

const TAKES: Take[] = [
  take("B-041", "frame", 1),
  take("B-041", "frame", 2),
  take("B-041", "video", 1),
  take("B-041", "video", 2, { status: "missing", handle: undefined }),
  take("H1-L01", "line", 1),
  take("S-CAST1", "image", 1),
  take("A-1", "extra", 1),
  take("H1-B01", "frame", 1),
];
const MARKS: Mark[] = [
  mark("S-CAST1", "image", "approve", AT + 3, { takeId: "tk_S-CAST1_image_1", by: "kit" }),
  mark("H1-B01", "frame", "pick", AT + 5, { takeId: "tk_H1-B01_frame_1", by: "agent" }),
  mark("B-041", "frame", "approve", AT + 10, { takeId: "tk_B-041_frame_2" }),
  mark("B-041", "video", "redo", AT + 20, { takeId: "tk_B-041_video_1", note: "the hand moves" }),
];
const VERDICTS: Verdict[] = [
  verdict("tk_B-041_video_1", "mediaShape", "PASS"),
  verdict("tk_B-041_video_1", "noSpeech", "FAIL"),
  verdict("tk_H1-L01_line_1", "mediaShape", "PASS"),
  verdict("tk_H1-L01_line_1", "lineWords", "UNSURE"),
];

const plan = makePlan(SLOTS, REFS);
const all = () => rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "");

describe("the Storyboard rows (FR-PLN-05)", () => {
  it("FR-PLN-05: rows come in script order, one per slot, grouped by the playbook's groups", () => {
    const groups = all();
    expect(groups.map((g) => [g.id, g.label])).toEqual([
      ["sheets", "Cast & product"],
      ["lines", "Avatar lines"],
      ["brolls", "B-rolls"],
      ["assets", "Other media"],
    ]);
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([
      ["S-CAST1", "S-CAST2"],
      ["H1-L01", "H2-L01", "B-L01"], // the script's order (H1, H2, Body), not the slots' stored order
      ["H1-B01", "B-041", "CTA-B01"],
      ["A-1"],
    ]);
    const rows = flatRows(groups);
    expect(rows).toHaveLength(plan.slots.length); // one per slot
    expect(new Set(rows.map((r) => r.id)).size).toBe(plan.slots.length);
    // a timed kind (b-roll, avatar line) is the tall row; a sheet or a kept file the short one
    expect(rows.find((r) => r.id === "B-041")!.height).toBe(496);
    expect(rows.find((r) => r.id === "H1-L01")!.height).toBe(496);
    expect(rows.find((r) => r.id === "S-CAST1")!.height).toBe(450);
    expect(rows.find((r) => r.id === "A-1")!.height).toBe(450);
  });

  it("FR-PLN-05: a row carries words, want and why, references, every take and the checks", () => {
    const row = flatRows(all()).find((r) => r.id === "B-041")!;
    expect(row).toMatchObject({ words: "the lamp warms the whole room", idea: "Close on the lamp, the switch clicking on", why: "The words name the lamp", motion: "move", start: 0, seconds: 2.5, product: true });
    expect(row.refs).toEqual([
      { refId: "product", role: "product", name: "Desk lamp", missing: false },
      { refId: "host", role: "cast", name: "Host", missing: false },
    ]);
    // every take, part by part in the playbook's order, oldest first — the missing one too
    expect(row.parts.map((p) => [p.part, p.state, p.takes.map((c) => c.take.n)])).toEqual([
      ["frame", "approved", [1, 2]],
      ["video", "redo", [1, 2]],
    ]);
    const frame = row.parts[0];
    expect(frame.takes.map((c) => c.badge?.text ?? null)).toEqual([null, "✓"]); // approved by a person
    const video = row.parts[1];
    expect(video.takes[0].badge).toMatchObject({ text: "redo" });
    expect(video.takes[0].badge!.title).toContain("the hand moves"); // the note rides the tooltip
    expect(video.takes[1].take.status).toBe("missing");
    expect(row.state).toBe("redo");
    // the checks: the playbook names three for the video; with no take selected the newest ARRIVED take is judged,
    // and a named check without a verdict reads NOT CHECKED — never passed (ruling 2)
    expect(video.checks).toEqual(["startFrame", "mediaShape", "noSpeech"]);
    expect(chipsOf(row, null).map((c) => [c.takeId, c.checkId, c.answer])).toEqual([
      ["tk_B-041_video_1", "startFrame", "NOT_CHECKED"],
      ["tk_B-041_video_1", "mediaShape", "PASS"],
      ["tk_B-041_video_1", "noSpeech", "FAIL"],
    ]);
    expect(row.flags).toBe(1);
    // the selected take decides the chips: a start frame has no checks of its own
    expect(chipsOf(row, { slotId: "B-041", part: "frame", takeId: "tk_B-041_frame_1" })).toEqual([]);
    // the other badges: trust / kit / an agent's pick
    const sheet = flatRows(all()).find((r) => r.id === "S-CAST1")!;
    expect(sheet.parts[0].takes[0].badge!.text).toBe("kit ✓");
    const pick = flatRows(all()).find((r) => r.id === "H1-B01")!;
    expect(pick.parts[0]).toMatchObject({ state: "picked" });
    expect(pick.parts[0].takes[0].badge!.text).toBe("pick");
    // a reference the plan does not hold is shown, flagged — never dropped
    const lost = rowsOf(makePlan([{ ...SLOTS[5], refs: [{ refId: "gone", role: "style" }] }], REFS), [], [], [], "all", "");
    expect(flatRows(lost)[0].refs).toEqual([{ refId: "gone", role: "style", name: "gone", missing: true }]);
  });
});

describe("the ad to scale (FR-PLN-06)", () => {
  it("FR-PLN-06: the strip has a lane per hook and bars as wide as their seconds, coloured by state", () => {
    const strip = stripOf(plan, TAKES, MARKS);
    // one lane per hook, then ONE Body lane for body / cta / other
    expect(strip.lanes.map((l) => [l.id, l.label, l.kind])).toEqual([
      ["H1", "Hook 1", "hook"],
      ["H2", "Hook 2", "hook"],
      ["body", "Body", "body"],
    ]);
    const bars = (lane: string) => strip.lanes.find((l) => l.id === lane)!.bars.map((b) => [b.slotId, b.start, b.seconds, b.state]);
    // sheets and the kept upload are not timed: no bar; a slot with no start follows the one before it on its track; no seconds = 2
    expect(bars("H1")).toEqual([
      ["H1-L01", 0, 3, "to-review"],
      ["H1-B01", 0, 1.5, "picked"],
    ]);
    expect(bars("H2")).toEqual([["H2-L01", 0, 2.5, "nothing"]]);
    expect(bars("body")).toEqual([
      ["B-L01", 0, 4, "nothing"],
      ["B-041", 0, 2.5, "redo"],
      ["CTA-B01", 2.5, 2, "nothing"],
    ]);
    expect(strip.lanes.find((l) => l.id === "body")!.tracks).toEqual(["line", "broll"]); // b-rolls over the avatar lines do not hide them
    expect(strip.end).toBe(4.5);
    // coloured by state: a bar's colour is its state's token, and a bar spans exactly its seconds on the lane
    const body = strip.lanes.find((l) => l.id === "body")!;
    const brolls = body.bars.filter((b) => b.track === "broll");
    const g = laneGradient(brolls, strip.end);
    expect(g).toContain(`${STATE_COLOR.redo} 0%`); // B-041 starts at 0 s
    expect(g).toContain(STATE_COLOR.nothing);
    expect(g).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i); // tokens only
    expect(STATE_COLOR).toMatchObject({ approved: "var(--ok)", redo: "var(--danger)" });
    const pct = (s: number) => (s / strip.end) * 100;
    expect(g).toContain(`${pct(2.5).toFixed(3)}%`); // CTA-B01 begins where B-041 ends
  });
});

describe("the Storyboard stays light (NFR-PERF-03)", () => {
  it("NFR-PERF-03: 400 slots mount at most 14 rows", () => {
    const heights = Array.from({ length: 400 }, () => 196);
    const viewport = 900;
    const max = 400 * 196 - viewport;
    let most = 0;
    for (let top = 0; top <= max; top += 37) {
      const [start, end] = visibleRange(top, viewport, heights);
      most = Math.max(most, end - start);
      // every row on screen is mounted
      expect(start).toBeLessThanOrEqual(Math.floor(top / 196));
      expect(end).toBeGreaterThanOrEqual(Math.min(400, Math.ceil((top + viewport) / 196)));
    }
    expect(most).toBeLessThanOrEqual(14);
    expect(visibleRange(max, viewport, heights)[1]).toBe(400);
    expect(visibleRange(0, viewport, [])).toEqual([0, 0]);
    // mixed heights (group headers, short sheet rows) window the same way
    const mixed = [30, ...Array.from({ length: 50 }, () => 150), 30, ...Array.from({ length: 350 }, () => 196)];
    const [s, e] = visibleRange(5000, viewport, mixed);
    expect(e - s).toBeLessThanOrEqual(15);
  });

  it("NFR-PERF-03: a mounted row stays under the element budget", () => {
    // the heaviest row a kit gives: ten references, thirty takes of each part (frames, videos and kept extras), every check answered
    const refs = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, name: `Reference ${i}`, role: "style" }));
    const heavy = makePlan([{ ...SLOTS[5], refs: refs.map((r) => ({ refId: r.id, role: "style" as const })) }], refs);
    const takes: Take[] = [];
    const verdicts: Verdict[] = [];
    for (const part of ["frame", "video", "extra"] as const) {
      for (let n = 1; n <= 30; n++) {
        const t = take("B-041", part, n, n % 7 === 0 ? { status: "missing", handle: undefined } : {});
        takes.push(t);
        for (const c of ["startFrame", "mediaShape", "noSpeech", "lineWords", "extraOne", "extraTwo", "extraThree", "extraFour"]) verdicts.push(verdict(t.id, c, n % 2 ? "FAIL" : "PASS"));
      }
    }
    const marks = takes.filter((_, i) => i % 3 === 0).map((t, i) => mark(t.slotId, t.part, i % 2 ? "pick" : "redo", AT + i, { takeId: t.id, note: "again" }));
    const row = flatRows(rowsOf(heavy, takes, marks, verdicts, "all", ""))[0];
    expect(row.parts.map((p) => p.takes.length)).toEqual([30, 30, 30]); // every take is in the model…
    const estimate = (sel: Parameters<typeof rowElementEstimate>[1]) => rowElementEstimate(row, sel, true);
    // …but a mounted row draws a window of them, whatever is selected
    expect(estimate(null)).toBeLessThanOrEqual(ROW_BUDGET);
    expect(estimate({ slotId: "B-041", part: "video", takeId: "tk_B-041_video_15" })).toBeLessThanOrEqual(ROW_BUDGET);
    expect(estimate({ slotId: "B-041", part: "extra", takeId: "tk_B-041_extra_1" })).toBeLessThanOrEqual(ROW_BUDGET);
    expect(ROW_BUDGET).toBe(120);
    // 14 mounted rows stay under 2,000 elements with room for the header, the strip and the player
    expect(14 * estimate(null)).toBeLessThan(2000 - 300);
    // a light row is light
    const light = flatRows(all()).find((r) => r.id === "S-CAST2")!;
    expect(rowElementEstimate(light, null, true)).toBeLessThan(40);
  });
});

describe("the filter bar", () => {
  it("filters and search count and select the right rows", () => {
    // the counts: one state per slot (a pick is still waiting for a person: To review), check flags beside them
    expect(countsOf(flatRows(all()))).toEqual({ all: 9, review: 3, redo: 1, approved: 1, progress: 0, flags: 2 });
    const ids = (f: Parameters<typeof rowsOf>[4], q = "") => flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, f, q)).map((r) => r.id);
    expect(ids("review")).toEqual(["H1-L01", "H1-B01", "A-1"]);
    expect(ids("redo")).toEqual(["B-041"]);
    expect(ids("approved")).toEqual(["S-CAST1"]);
    expect(ids("progress")).toEqual([]);
    expect(ids("flags")).toEqual(["H1-L01", "B-041"]);
    // search: words, ideas, prompts and references, every word must match, any case
    expect(ids("all", "WARMS")).toEqual(["B-L01", "B-041"]);
    expect(ids("all", "warms switch")).toEqual(["B-041"]);
    expect(ids("all", "desk lamp")).toEqual(["B-041"]); // a reference's name (and a prompt)
    expect(ids("review", "evening")).toEqual(["H1-L01", "H1-B01"]);
    expect(countsOf(flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "evening")))).toMatchObject({ all: 2, review: 2, flags: 1 });
    // with no verdicts (the verify plugin off) nothing is flagged
    expect(countsOf(flatRows(rowsOf(plan, TAKES, MARKS, null, "all", "")))).toMatchObject({ flags: 0 });

    // selecting: Down from nothing lands on the first SHOWN row and its take that needs a person
    const review = flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "review", ""));
    const first = moveSlot(review, null, 1)!;
    expect(first).toEqual({ slotId: "H1-L01", part: "line", takeId: "tk_H1-L01_line_1" });
    const second = moveSlot(review, first, 1)!;
    expect(second).toMatchObject({ slotId: "H1-B01", part: "frame", takeId: "tk_H1-B01_frame_1" });
    expect(moveSlot(review, moveSlot(review, second, 1), 1)).toMatchObject({ slotId: "A-1" }); // the end stays put
    expect(moveSlot(review, { slotId: "A-1" }, 1)).toMatchObject({ slotId: "A-1" });
    expect(moveSlot(review, first, -1)).toMatchObject({ slotId: "H1-L01" });
    expect(moveSlot([], null, 1)).toBeNull();
    // a slot whose frame is approved opens on the part still open (the video), its newest take that arrived (take 2's file is missing)
    const rows = flatRows(all());
    expect(moveSlot(rows, { slotId: "H1-B01" }, 1)).toEqual({ slotId: "B-041", part: "video", takeId: "tk_B-041_video_1" });
    // Right / Left walk every take of the row, part by part
    const b041 = rows.find((r) => r.id === "B-041")!;
    const walk: string[] = [];
    let sel = moveTake(b041, null, 1);
    while (sel && !walk.includes(sel.takeId!)) {
      walk.push(sel.takeId!);
      sel = moveTake(b041, sel, 1);
    }
    expect(walk).toEqual(["tk_B-041_frame_1", "tk_B-041_frame_2", "tk_B-041_video_1", "tk_B-041_video_2"]);
    expect(moveTake(b041, { slotId: "B-041", part: "frame", takeId: "tk_B-041_frame_1" }, -1)).toMatchObject({ takeId: "tk_B-041_frame_1" });
    expect(moveTake(rows.find((r) => r.id === "S-CAST2")!, null, 1)).toBeNull(); // no takes: nothing to select
  });
});

describe("live work and the open plan", () => {
  afterEach(() => {
    resetLiveSlots();
    setActivePlan(null);
  });

  it("FR-PLN-05: a slot with live work shows as in progress", () => {
    const stateOf = (id: string) => flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "", liveSlotsOf(plan.id))).find((r) => r.id === id)!.state;
    const idle = countsOf(flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "", liveSlotsOf(plan.id)))).progress;
    expect(idle).toBe(0);
    markLive(plan.id, ["B-041"]);
    expect(stateOf("B-041")).toBe("in-progress");
    const rows = flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "", liveSlotsOf(plan.id)));
    expect(countsOf(rows).progress).toBe(1);
    expect(flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "progress", "", liveSlotsOf(plan.id))).map((r) => r.id)).toEqual(["B-041"]);
    expect(stripOf(plan, TAKES, MARKS, liveSlotsOf(plan.id)).lanes.flatMap((l) => l.bars).find((b) => b.slotId === "B-041")?.state).toBe("in-progress");
    clearLive(plan.id, ["B-041"]);
    expect(liveSlotsOf(plan.id).size).toBe(0);
    expect(stateOf("B-041")).not.toBe("in-progress");
    expect(countsOf(flatRows(rowsOf(plan, TAKES, MARKS, VERDICTS, "all", "", liveSlotsOf(plan.id)))).progress).toBe(0);
  });

  it("FR-PLN-03: the Storyboard's open plan is the one Ctrl+Z undoes", async () => {
    void openPlan("plan_x"); // the read fails in Node; the active plan is set first
    expect(activePlanId()).toBe("plan_x");
    await openPlan(null);
    expect(activePlanId()).toBeNull();
  });
});
