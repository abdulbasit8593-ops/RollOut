/**
 * The sequence card's deck and summary (the node standard S8 — rebuild step
 * F5), pure:
 *
 * - `deckLayout(n, stage, ar)` never cuts the deck: for n = 1..5, three
 *   stages (the declared card's 280 x 288, a small 200 x 140, a flat 320 x
 *   100) and three ratios (9:16, 1:1, 16:9), every card's ROTATED bounding
 *   box lies inside [pad, stage - pad]; the fan spreads, turns by today's
 *   step and is centred; the cards keep the sequence's ratio.
 * - the summary the facts provider hands the card: gone / empty / deck,
 *   posters capped at five in timeline order, lanes, the ratio, "current";
 *   the chips function, the facts line, the foot's background.
 * - the provider's pure helpers: which documents changed, which were renamed.
 */
import { describe, expect, it } from "vitest";
import { deckLayout, deckRotStep, deckStage, rotatedBox, DECK_FACTS_H, DECK_LANES_H, DECK_MAX, DECK_PAD } from "../src/plugins/sequence-node/deck";
import { factsLine, footBackground, readSeqSummary, seqChips, seqSummary, SEQ_FACTS } from "../src/plugins/sequence-node/summary";
import { changedDocIds, staleCardNames } from "../src/plugins/sequence-node/facts";
import { stageKind } from "../src/plugins/sequence-node/SequenceStill";
import { bodyRect } from "../src/kernel/registry/nodeGeometry";
import type { NodeTypeManifest } from "../src/kernel/protocol/manifests";
import type { Clip, TimelineDoc, Track } from "../src/plugins/studio/timeline/model";

const EPS = 1e-6;
const STAGES = [
  { w: 280, h: 288 },
  { w: 200, h: 140 },
  { w: 320, h: 100 },
];
const RATIOS = [0.5625, 1, 1.778];

describe("deckLayout never cuts the deck", () => {
  it("the declared card's stage is 280 x 288 (the body minus the lanes strip and the facts row)", () => {
    const m = { ui: { size: { mode: "fixed", w: 280, h: 360 }, header: { variant: "bar" } } } as unknown as NodeTypeManifest;
    const body = bodyRect(m, { w: 280, h: 360 }, {});
    expect(body).toEqual({ x: 0, y: 28, w: 280, h: 332 });
    expect(deckStage(body)).toEqual({ w: 280, h: 332 - DECK_FACTS_H - DECK_LANES_H });
    expect(deckStage(body)).toEqual({ w: 280, h: 288 });
  });

  for (const stage of STAGES)
    for (const ar of RATIOS)
      for (let n = 1; n <= DECK_MAX; n++)
        it(`n=${n}, stage ${stage.w}x${stage.h}, ratio ${ar}: every rotated card inside the padded stage`, () => {
          const cards = deckLayout(n, stage, ar);
          expect(cards).toHaveLength(n);
          for (const c of cards) {
            const b = rotatedBox(c.w, c.h, c.rot);
            expect(c.cx - b.w / 2).toBeGreaterThanOrEqual(DECK_PAD - EPS);
            expect(c.cx + b.w / 2).toBeLessThanOrEqual(stage.w - DECK_PAD + EPS);
            expect(c.cy - b.h / 2).toBeGreaterThanOrEqual(DECK_PAD - EPS);
            expect(c.cy + b.h / 2).toBeLessThanOrEqual(stage.h - DECK_PAD + EPS);
            expect(c.w / c.h).toBeCloseTo(ar, 6); // the sequence's own ratio
            expect(c.w).toBeGreaterThan(0);
          }
          // the fan: centred, turned by today's step, spread left to right
          const mid = cards.reduce((a, c) => a + c.cx, 0) / n;
          expect(mid).toBeCloseTo(stage.w / 2, 6);
          if (n > 1) {
            expect(cards[1].rot - cards[0].rot).toBeCloseTo(deckRotStep(n), 9);
            expect(cards[1].cx - cards[0].cx).toBeGreaterThan(0.15 * cards[0].w);
          }
        });

  it("a card fills the stage's height when the width allows (one portrait poster in the declared card is 268 tall)", () => {
    const [c] = deckLayout(1, { w: 280, h: 288 }, 0.5625);
    expect(c.h).toBeCloseTo(288 - 2 * DECK_PAD, 3);
    expect(c.rot).toBe(0);
  });

  it("the declared card's five-poster portrait deck is today's size or larger (118 px posters then)", () => {
    const cards = deckLayout(5, { w: 280, h: 288 }, 0.5625);
    expect(cards[0].w).toBeGreaterThanOrEqual(118);
  });

  it("nothing to lay out, or no room: an empty list; a bad ratio falls back to 9:16", () => {
    expect(deckLayout(0, { w: 280, h: 288 }, 1)).toEqual([]);
    expect(deckLayout(3, { w: 15, h: 288 }, 1)).toEqual([]);
    expect(deckLayout(3, { w: 280, h: 0 }, 1)).toEqual([]);
    const [c] = deckLayout(1, { w: 280, h: 288 }, Number.NaN);
    expect(c.w / c.h).toBeCloseTo(9 / 16, 6);
  });

  it("rotatedBox: an unturned card is itself; a quarter turn swaps the sides", () => {
    expect(rotatedBox(10, 20, 0)).toEqual({ w: 10, h: 20 });
    const q = rotatedBox(10, 20, 90);
    expect(q.w).toBeCloseTo(20, 9);
    expect(q.h).toBeCloseTo(10, 9);
  });
});

/* ------------------------------------------------------------------ the summary */

const clip = (id: string, posterKey?: string, startSec = 0): Clip =>
  ({ id, kind: "video", name: id, startSec, inSec: 0, outSec: 2, speed: 1, volume: 1, muted: false, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, enabled: true, keyframes: [], ...(posterKey ? { posterKey } : {}) }) as unknown as Clip;
const track = (id: string, kind: Track["kind"], clips: Clip[]): Track => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips });
const timeline = (id: string, tracks: Track[], over: Partial<TimelineDoc> = {}): TimelineDoc =>
  ({ schemaVersion: 1, id, projectId: "p", name: `Seq ${id}`, fps: 30, width: 1080, height: 1920, tracks, markers: [], settings: { magnet: true, snapping: true, linkage: true, previewAxis: false }, createdAt: 0, updatedAt: 0, ...over }) as TimelineDoc;

describe("the card's summary (facts.ext['seq.summary'])", () => {
  it("a gone card: gone, nothing to fan, the 9:16 ratio; the stage calls to rebuild", () => {
    const s = seqSummary(undefined, false);
    expect(s).toMatchObject({ gone: true, clipCount: 0, posters: [], tracks: [], current: false });
    expect(stageKind(s)).toBe("gone");
    expect(stageKind(null)).toBe("gone"); // before the provider answered
    expect(factsLine(s)).toBe("—");
  });

  it("an empty sequence calls for videos; clips without posters draw one blank frame", () => {
    const empty = seqSummary(timeline("e", [track("t1", "video", []), track("t2", "audio", [])]), false);
    expect(stageKind(empty)).toBe("empty");
    expect(empty.tracks).toEqual([{ kind: "video", filled: false }, { kind: "audio", filled: false }]);
    expect(factsLine(empty)).toBe("0:00 · 0 clips · 2 tracks");
    const blank = seqSummary(timeline("b", [track("t1", "video", [clip("c1")])]), false);
    expect(stageKind(blank)).toBe("blank");
  });

  it("posters: the first five clips that carry one, in timeline order; the ratio is the document's; current rides along", () => {
    const clips = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => clip(id, i === 1 ? undefined : `poster:${id}`, i * 2));
    const doc = timeline("d", [track("v", "video", clips), track("a", "audio", [clip("snd")])], { width: 1920, height: 1080 });
    const s = seqSummary(doc, true);
    expect(s.posters.map((p) => p.clipId)).toEqual(["a", "c", "d", "e", "f"]);
    expect(s.posters[0]).toEqual({ clipId: "a", posterKey: "poster:a" });
    expect(s).toMatchObject({ name: "Seq d", clipCount: 8, trackCount: 2, current: true, gone: false });
    expect(s.ar).toBeCloseTo(16 / 9, 9);
    expect(s.durationSec).toBe(14);
    expect(factsLine(s)).toBe("0:14 · 8 clips · 2 tracks");
    expect(stageKind(s)).toBe("deck");
    // memoised per document: the arrays are the same objects whatever `current` says
    expect(seqSummary(doc, false).posters).toBe(s.posters);
  });

  it("the facts reader and the header chip: 'current' only for the current card", () => {
    const doc = timeline("d", [track("v", "video", [clip("a", "poster:a")])]);
    const on = { [SEQ_FACTS]: seqSummary(doc, true) };
    const off = { [SEQ_FACTS]: seqSummary(doc, false) };
    expect(readSeqSummary(on)?.current).toBe(true);
    expect(readSeqSummary({})).toBeNull();
    expect(readSeqSummary({ [SEQ_FACTS]: "junk" })).toBeNull();
    const node = { id: "s1", type: "seq.sequence", data: {} };
    expect(seqChips(node, on)).toEqual([{ id: "current", label: "current", tone: "accent", title: "The strip under the canvas shows this sequence" }]);
    expect(seqChips(node, off)).toEqual([]);
    expect(seqChips(node, undefined)).toEqual([]);
  });

  it("the foot is one background: a bar per track (an empty track's bar faint), then the hairline over the facts row", () => {
    expect(footBackground([], 18)).toBe("linear-gradient(var(--border), var(--border)) 0 18px / 100% 1px no-repeat");
    const bg = footBackground(
      [
        { kind: "video", filled: true },
        { kind: "audio", filled: false },
        { kind: "text", filled: true },
      ],
      18,
    );
    expect(bg.split(", linear-gradient(")).toHaveLength(4); // three lanes + the hairline
    expect(bg).toContain("linear-gradient(var(--video), var(--video)) 10px 2px / calc(100% - 20px) 2px no-repeat");
    expect(bg).toContain("color-mix(in srgb, var(--accent) 35%, transparent)");
    expect(bg).toContain("var(--note)) 10px 8px");
    expect(bg).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i); // tokens only
  });
});

describe("the provider's pure helpers", () => {
  it("changedDocIds: added, removed and replaced documents; an untouched one is not named", () => {
    const a = timeline("a", []);
    const b = timeline("b", []);
    const c = timeline("c", []);
    const b2 = { ...b, updatedAt: 5 };
    expect([...changedDocIds([a, b], [a, b2, c])].sort()).toEqual(["b", "c"]);
    expect([...changedDocIds([a, b], [a])]).toEqual(["b"]);
    expect(changedDocIds([a], [a]).size).toBe(0);
  });

  it("staleCardNames: a card whose name is not its document's takes the document's; a blank or missing document leaves it", () => {
    const a = { ...timeline("a", []), name: "Intro" };
    const b = { ...timeline("b", []), name: "  " };
    const cards = [
      { id: "n1", name: "Sequence 01", sequenceId: "a" }, // stale (renamed while another canvas was open)
      { id: "n2", name: "Intro", sequenceId: "a" }, // in step
      { id: "n3", name: "Sequence 03", sequenceId: "b" }, // a blank document name
      { id: "n4", name: "Sequence 04", sequenceId: "gone" }, // no document
      { id: "n5", name: undefined, sequenceId: "a" }, // no name saved
    ];
    expect(staleCardNames(cards, [a, b])).toEqual(
      new Map([
        ["n1", "Intro"],
        ["n5", "Intro"],
      ]),
    );
    expect(staleCardNames([], [a]).size).toBe(0);
  });
});
