/**
 * Canvas sequences (2026-09-17): the timeline under the canvas is an ordinary
 * TimelineDoc tagged with `origin`. Headless: a card becomes its own sequence
 * (its trim / speed carried, the sound inside the video clip), free ones are
 * plain, the filters split canvas from Studio sequences, a sequence becomes a
 * compound-clip input with FRESH nested ids (a "seq:<id>" pool id), the model
 * round-trips `origin`, and the captions helpers pick the newest transcription.
 */
import { describe, expect, it } from "vitest";
import { TimelineViewSchema, docDuration, mainTrack, resolveAt, timelineView } from "../src/plugins/studio/timeline/model";
import { addClip, buildClip, createDoc } from "../src/plugins/studio/timeline/ops";
import { SEQ_PREFIX, buildCanvasSequence, canvasSequencesOf, clipInputOfCard, compoundInputOf, isSeqId, seqCardFold, seqCardsOf, seqIdOf, sequenceOfCard, studioSequencesOf, wordAt, wordsFor, wordsOwnerOf } from "../src/plugins/studio/canvasSequences";

const card = { id: "n1", type: "video", data: { name: "Clip one", blobKey: "genvid:n1", posterKey: "poster:n1", durationSec: 12, trim: { inSec: 2, outSec: 9 }, speed: 1.5 } };

describe("a card's own sequence", () => {
  it("carries the card as the main clip: its trim as the source window, its speed, its poster; the origin names the canvas AND the card", () => {
    const doc = buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "Clip one", card, now: 5 });
    expect(doc.origin).toEqual({ canvasId: "c1", nodeId: "n1" });
    const main = mainTrack(doc)!;
    expect(main.clips).toHaveLength(1);
    expect(main.clips[0]).toMatchObject({ kind: "video", nodeId: "n1", inSec: 2, outSec: 9, speed: 1.5, posterKey: "poster:n1", sourceDurationSec: 12, muted: false, volume: 1 });
    expect(doc.tracks.filter((t) => t.kind === "audio").flatMap((t) => t.clips)).toHaveLength(0); // the sound rides INSIDE the video clip
    expect(docDuration(doc)).toBeCloseTo(7 / 1.5, 5);
    expect(resolveAt(doc, 1).find((a) => a.clip.id === main.clips[0].id)).toBeTruthy();
  });
  it("a free sequence has no card and no clips; a card without bytes gives an empty one", () => {
    const free = buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "Timeline 01" });
    expect(free.origin).toEqual({ canvasId: "c1" });
    expect(free.tracks.flatMap((t) => t.clips)).toHaveLength(0);
    expect(clipInputOfCard({ id: "x", type: "video", data: { name: "no bytes" } })).toBeNull();
    expect(buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "n", card: { id: "x", type: "video", data: {} } }).tracks.flatMap((t) => t.clips)).toHaveLength(0);
  });
  it("the filters split this canvas's sequences from the Studio's, and find a card's own", () => {
    const a = buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "a", card });
    const b = buildCanvasSequence({ projectId: "p", canvasId: "c2", name: "b" });
    const s = createDoc({ id: "s", projectId: "p", name: "Studio", now: 0 });
    expect(canvasSequencesOf([a, b, s], "c1").map((d) => d.id)).toEqual([a.id]);
    expect(studioSequencesOf([a, b, s]).map((d) => d.id)).toEqual(["s"]);
    expect(sequenceOfCard([a, b, s], "c1", "n1")?.id).toBe(a.id);
    expect(sequenceOfCard([a, b, s], "c2", "n1")).toBeUndefined();
  });
  it("origin survives the read model and its schema", () => {
    const a = buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "a", card });
    const v = timelineView(a);
    expect(v.origin).toEqual({ canvasId: "c1", nodeId: "n1" });
    expect(TimelineViewSchema.parse(v).origin).toEqual({ canvasId: "c1", nodeId: "n1" });
    expect(timelineView(createDoc({ id: "s", projectId: "p", name: "S", now: 0 }))).not.toHaveProperty("origin");
  });
});

describe("a sequence as a compound clip (seq:<id>)", () => {
  it("copies the tracks with fresh ids, spans the sequence, takes the first poster, remembers the sequence; buildClip accepts it without a handle", () => {
    let doc = buildCanvasSequence({ projectId: "p", canvasId: "c1", name: "Intro", card });
    doc = addClip(doc, doc.tracks.find((t) => t.kind === "audio")?.id ?? mainTrack(doc)!.id, { kind: "audio", handle: { src: "blob", key: "a" }, name: "music", outSec: 3 }).doc;
    const input = compoundInputOf(doc);
    expect(input).toMatchObject({ kind: "compound", name: "Intro", posterKey: "poster:n1", sequenceId: doc.id });
    expect(input.outSec).toBeCloseTo(docDuration(doc), 5);
    const srcIds = new Set(doc.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]));
    for (const t of input.compound!.tracks) {
      expect(srcIds.has(t.id)).toBe(false);
      expect(t.main).toBeUndefined();
      for (const c of t.clips) expect(srcIds.has(c.id)).toBe(false);
    }
    expect(input.compound!.tracks.flatMap((t) => t.clips)).toHaveLength(2);
    const clip = buildClip(input);
    expect(clip.kind).toBe("compound");
    expect(clip.compound!.tracks).toHaveLength(input.compound!.tracks.length);
    expect(() => buildClip({ kind: "compound", name: "x" })).toThrow();
  });
  it("the id prefix", () => {
    expect(isSeqId(`${SEQ_PREFIX}abc`)).toBe(true);
    expect(isSeqId("node-1")).toBe(false);
    expect(seqIdOf(`${SEQ_PREFIX}abc`)).toBe("abc");
  });
});

describe("the sequence cards of a canvas as one string (the Studio's structure fold)", () => {
  it("seqCardFold keeps nodeId:sequenceId pairs in node order (duck-typed on data.sequenceId); seqCardsOf reads them back", () => {
    const nodes = [
      { id: "a", data: { sequenceId: "s1" } },
      { id: "b", data: { name: "video" } },
      { id: "c", data: { sequenceId: "s2" } },
      { id: "d", data: { sequenceId: 7 } },
    ];
    expect(seqCardFold(nodes)).toBe("a:s1,c:s2");
    expect(seqCardFold([])).toBe("");
    expect(seqCardsOf("a:s1,c:s2")).toEqual([
      { id: "a", data: { sequenceId: "s1" } },
      { id: "c", data: { sequenceId: "s2" } },
    ]);
    expect(seqCardsOf("")).toEqual([]);
  });
});

describe("captions", () => {
  const w = (text: string, start: number, end: number) => ({ text, start, end });
  it("a card's own words win; else the NEWEST transcriber pointing at it; else none", () => {
    const own = { id: "v", data: { words: [w("a", 0, 1)] } };
    expect(wordsFor(own, [own])).toHaveLength(1);
    const video = { id: "v", data: {} };
    const t1 = { id: "t1", data: { sourceNodeId: "v", words: [w("old", 0, 1)], transcribedAt: 1 } };
    const t2 = { id: "t2", data: { sourceNodeId: "v", words: [w("new", 0, 1), w("er", 1, 2)], transcribedAt: 2 } };
    const other = { id: "t3", data: { sourceNodeId: "w", words: [w("x", 0, 1)], transcribedAt: 9 } };
    expect(wordsFor(video, [video, t1, t2, other]).map((x) => x.text)).toEqual(["new", "er"]);
    expect(wordsFor(video, [video, other])).toEqual([]);
    // WHICH card holds them (the canvas strip folds this primitive once per structure change, then reads that card's data)
    expect(wordsOwnerOf(own, [own])).toBe("v");
    expect(wordsOwnerOf(video, [video, t1, t2, other])).toBe("t2");
    expect(wordsOwnerOf(video, [video, other])).toBeNull();
    expect(wordsFor(video, [video, t1, t2, other])).toBe(t2.data.words); // the card's own array, never a copy
  });
  it("wordAt finds the spoken word with a 50 ms grace", () => {
    const words = [w("a", 0, 0.5), w("b", 0.6, 1), w("c", 1.5, 2)];
    expect(wordAt(words, 0.2)).toBe(0);
    expect(wordAt(words, 1.03)).toBe(1);
    expect(wordAt(words, 1.2)).toBe(-1);
    expect(wordAt(words, 1.9)).toBe(2);
    expect(wordAt([], 1)).toBe(-1);
  });
});
