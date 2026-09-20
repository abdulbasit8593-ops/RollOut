/**
 * Compound clips opened in isolation (2026-09-20): the pure half. An opened
 * compound is a transient document tagged `sub`; its edits write back into
 * the clip (span follows when whole, a trim stays, the name follows), the
 * first edit CUTS the link to a canvas sequence, a clip that is gone closes
 * its composition, a linked refresh skips a clip that is open, and the tabs
 * order puts a composition right after its document.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, IDENTITY_TRANSFORM, TimelineViewSchema, docDuration, findClip, timelineView, type Clip, type ClipKind, type TimelineDoc, type Track } from "../src/plugins/studio/timeline/model";
import { makeCompound, trimClip } from "../src/plugins/studio/timeline/ops";
import { refreshLinkedCompounds } from "../src/plugins/studio/canvasSequences";
import { buildSubComposition, openCompoundClipIds, orderWithSubs, orphanSubCompositions, refreshSubCompositions, subIdOf, writeBackSubComposition } from "../src/plugins/studio/subCompositions";

const H = { src: "blob" as const, key: "genvid:n1" };
function mk(kind: ClipKind, id: string, start: number, inSec: number, outSec: number, extra: Partial<Clip> = {}): Clip {
  return { id, kind, name: id, startSec: start, inSec, outSec, speed: 1, volume: 1, muted: false, opacity: 1, transform: { ...IDENTITY_TRANSFORM }, enabled: true, keyframes: [], handle: H, sourceDurationSec: 10, posterKey: `poster:${id}`, ...extra };
}
const trk = (id: string, kind: Track["kind"], clips: Clip[], extra: Partial<Track> = {}): Track => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips: [...clips].sort((a, b) => a.startSec - b.startSec), ...extra });
const D = (id: string, tracks: Track[], extra: Partial<TimelineDoc> = {}): TimelineDoc => ({ schemaVersion: 2 as const, id, projectId: "p", name: id, fps: 30, width: 1080, height: 1920, tracks, markers: [], settings: { ...DEFAULT_SETTINGS }, createdAt: 0, updatedAt: 0, ...extra });

/** a timeline with one compound clip (A 0–4 and B 4–8 inside), and the compound's id */
function withCompound(): { doc: TimelineDoc; clipId: string } {
  const base = D("main", [trk("v1", "video", [mk("video", "A", 0, 0, 4), mk("video", "B", 4, 0, 4)], { main: true }), trk("a1", "audio", [])]);
  return makeCompound(base, ["A", "B"], "Intro");
}

describe("buildSubComposition", () => {
  it("copies the clip's nested tracks into a document of the parent's frame, tagged sub, with a main video track", () => {
    const { doc, clipId } = withCompound();
    const sub = buildSubComposition(doc, clipId, 7);
    expect(sub.id).toBe(subIdOf("main", clipId));
    expect(sub.sub).toEqual({ docId: "main", clipId });
    expect(sub.name).toBe("Intro");
    expect([sub.fps, sub.width, sub.height]).toEqual([30, 1080, 1920]);
    expect(sub.tracks.flatMap((t) => t.clips).map((c) => c.id).sort()).toEqual(["A", "B"]);
    expect(sub.tracks.some((t) => t.main)).toBe(true);
    expect(sub.origin).toBeUndefined();
    expect(docDuration(sub)).toBe(8);
    // a copy: the parent's clip keeps its own track objects
    expect(sub.tracks[0]).not.toBe(findClip(doc, clipId)!.clip.compound!.tracks[0]);
  });
  it("refuses a clip that is not a compound", () => {
    const doc = D("main", [trk("v1", "video", [mk("video", "A", 0, 0, 4)], { main: true })]);
    expect(() => buildSubComposition(doc, "A", 1)).toThrow(/not a compound/);
    expect(() => buildSubComposition(doc, "nope", 1)).toThrow(/not a compound/);
  });
  it("the read model carries sub (and its schema accepts it)", () => {
    const { doc, clipId } = withCompound();
    const v = timelineView(buildSubComposition(doc, clipId, 7));
    expect(v.sub).toEqual({ docId: "main", clipId });
    expect(TimelineViewSchema.safeParse(v).success).toBe(true);
    expect(timelineView(doc).sub).toBeUndefined();
  });
});

describe("writeBackSubComposition", () => {
  it("is null while nothing inside changed (opening alone keeps the clip, and its link)", () => {
    const { doc, clipId } = withCompound();
    const linked = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, linkedSequenceId: "seqX", linkedAt: 3 } : c)) })) };
    const sub = buildSubComposition(linked, clipId, 7);
    expect(writeBackSubComposition(linked, sub, 9)).toBeNull();
  });
  it("an edit inside lands in the clip: the tracks, the span (whole → follows), and the link to a canvas sequence is cut", () => {
    const { doc, clipId } = withCompound();
    const linked = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, linkedSequenceId: "seqX", linkedAt: 3 } : c)) })) };
    const sub = buildSubComposition(linked, clipId, 7);
    const edited = { ...trimClip(sub, "B", { outSec: 2 }), updatedAt: 8 }; // B now 4–6 → the inside is 6 s long
    const next = writeBackSubComposition(linked, edited, 9)!;
    expect(next).not.toBeNull();
    expect(next.updatedAt).toBe(9);
    const clip = findClip(next, clipId)!.clip;
    expect(clip.linkedSequenceId).toBeUndefined();
    expect(clip.linkedAt).toBeUndefined();
    expect(clip.sourceDurationSec).toBe(6);
    expect(clip.outSec).toBe(6); // it was whole (0–8 of 8), so it follows
    expect(clip.compound!.tracks.flatMap((t) => t.clips).find((c) => c.id === "B")!.outSec).toBe(2);
    expect(clip.compound!.tracks.every((t) => !("main" in t))).toBe(true); // the nested shape keeps no main flag
    // the other clips and tracks are untouched
    expect(next.tracks.find((t) => t.id === "a1")).toBe(linked.tracks.find((t) => t.id === "a1"));
  });
  it("a trim the compound had stays (clamped to the new span); the name follows", () => {
    const { doc, clipId } = withCompound();
    const cut = trimClip(doc, clipId, { outSec: 7 }); // the compound shows 0–7 of 8
    const sub = { ...buildSubComposition(cut, clipId, 7), name: "Opening" };
    const shorter = { ...trimClip(sub, "B", { outSec: 1 }), updatedAt: 8 }; // inside now 5 s
    const clip = findClip(writeBackSubComposition(cut, shorter, 9)!, clipId)!.clip;
    expect(clip.name).toBe("Opening");
    expect(clip.sourceDurationSec).toBe(5);
    expect(clip.outSec).toBe(5); // min(7, 5)
    expect(clip.inSec).toBe(0);
  });
  it("ignores a document that is not the parent, and a clip that is gone", () => {
    const { doc, clipId } = withCompound();
    const sub = { ...buildSubComposition(doc, clipId, 7), updatedAt: 8 };
    expect(writeBackSubComposition(D("other", []), sub, 9)).toBeNull();
    const without = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) })) };
    expect(writeBackSubComposition(without, sub, 9)).toBeNull();
  });
});

describe("refreshSubCompositions / orphans / open ids", () => {
  it("writes each changed composition once (synced remembers updatedAt) and carries a nested one up a level on the next pass", () => {
    const { doc, clipId } = withCompound();
    const sub = buildSubComposition(doc, clipId, 7);
    const synced = new Map<string, number>();
    expect(refreshSubCompositions([doc, sub], 9, synced)).toEqual([]); // opened = in step: nothing to write
    const edited = { ...trimClip(sub, "B", { outSec: 2 }), updatedAt: 8 };
    const [p1] = refreshSubCompositions([doc, edited], 9, synced);
    expect(p1.id).toBe("main");
    expect(findClip(p1, clipId)!.clip.sourceDurationSec).toBe(6);
    expect(refreshSubCompositions([p1, edited], 10, synced)).toEqual([]); // the same updatedAt again: written already
    // nested: a compound inside the opened composition, opened too
    const inner = makeCompound(edited, ["A"], "Inner");
    const innerSub = { ...buildSubComposition(inner.doc, inner.clipId, 11), updatedAt: 11 };
    const innerEdited = { ...trimClip(innerSub, "A", { outSec: 3 }), updatedAt: 12 };
    const synced2 = new Map<string, number>();
    const pass1 = refreshSubCompositions([p1, { ...inner.doc, updatedAt: 11 }, innerEdited], 13, synced2);
    // pass 1: the opened composition (edited.id) took the inner change and was stamped 13
    const mid = pass1.find((d) => d.id === edited.id)!;
    expect(mid.updatedAt).toBe(13);
    const innerClipMid = mid.tracks.flatMap((t) => t.clips).find((c) => c.id === inner.clipId)!;
    expect(innerClipMid.sourceDurationSec).toBe(3);
    // pass 2 (the store's subscription fires again on the changed documents): the main document takes the stamped composition
    const pass2 = refreshSubCompositions([pass1.find((d) => d.id === "main") ?? p1, mid, innerEdited], 14, synced2);
    const mainNow = pass2.find((d) => d.id === "main")!;
    const innerClipNow = findClip(mainNow, clipId)!.clip.compound!.tracks.flatMap((t) => t.clips).find((c) => c.id === inner.clipId)!;
    expect(innerClipNow.sourceDurationSec).toBe(3);
    expect(refreshSubCompositions([mainNow, mid, innerEdited], 15, synced2)).toEqual([]); // settled
  });
  it("a composition whose clip is gone is an orphan; the open clips are known", () => {
    const { doc, clipId } = withCompound();
    const sub = buildSubComposition(doc, clipId, 7);
    expect(orphanSubCompositions([doc, sub])).toEqual([]);
    expect(orphanSubCompositions([sub])).toEqual([sub.id]); // the document went
    const without = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clipId) })) };
    expect(orphanSubCompositions([without, sub])).toEqual([sub.id]); // the clip went
    expect([...openCompoundClipIds([doc, sub])]).toEqual([clipId]);
    expect(openCompoundClipIds([doc]).size).toBe(0);
  });
  it("a linked refresh skips a compound that is open as a composition", () => {
    const src = D("seq", [trk("v1", "video", [mk("video", "S", 0, 0, 3)], { main: true })], { origin: { canvasId: "c1" }, updatedAt: 50 });
    const { doc, clipId } = withCompound();
    const host = { ...doc, tracks: doc.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, linkedSequenceId: "seq", linkedAt: 3 } : c)) })) };
    expect(refreshLinkedCompounds([src, host], 60)).toHaveLength(1);
    expect(refreshLinkedCompounds([src, host], 60, new Set([clipId]))).toEqual([]);
  });
});

describe("orderWithSubs", () => {
  it("puts a composition right after its document, nested ones right after theirs, a parentless one last", () => {
    const a = D("a", []);
    const b = D("b", []);
    const subA = D("sub:a:x", [], { sub: { docId: "a", clipId: "x" } });
    const subSubA = D("sub:sub:a:x:y", [], { sub: { docId: "sub:a:x", clipId: "y" } });
    const lost = D("sub:z:q", [], { sub: { docId: "z", clipId: "q" } });
    expect(orderWithSubs([lost, subSubA, a, subA, b]).map((d) => d.id)).toEqual(["a", "sub:a:x", "sub:sub:a:x:y", "b", "sub:z:q"]);
    expect(orderWithSubs([]).length).toBe(0);
  });
});
