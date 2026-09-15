/**
 * Compound clips (2026-09-16, CapCut's): the pure ops — make one from a
 * selection (the nested timeline keeps the tracks, starts go relative, the
 * compound sits on the topmost video track spanning the clips), explode it
 * back (original tracks when they still exist), the resolver playing the
 * nested content at the compound's source second, duplicates with fresh
 * nested ids, and the read model's count.
 */
import { describe, expect, it } from "vitest";
import type { MediaHandle } from "../src/kernel/protocol/media";
import { DEFAULT_SETTINGS, IDENTITY_TRANSFORM, allClipsDeep, clipView, findClip, resolveAt, type Clip, type ClipKind, type TimelineDoc, type Track } from "../src/plugins/studio/timeline/model";
import { TimelineOpError, duplicateClips, explodeCompound, makeCompound, moveClip, splitAt } from "../src/plugins/studio/timeline/ops";

const H: MediaHandle = { src: "blob", key: "genvid:n1" };
let seq = 0;
function mk(kind: ClipKind, id: string, start: number, inSec: number, outSec: number, extra: Partial<Clip> = {}): Clip {
  seq += 1;
  const base: Clip = { id, kind, name: id, startSec: start, inSec, outSec, speed: 1, volume: 1, muted: false, opacity: 1, transform: { ...IDENTITY_TRANSFORM }, enabled: true, keyframes: [], handle: H, sourceDurationSec: 10 };
  return { ...base, ...extra };
}
const trk = (id: string, kind: Track["kind"], clips: Clip[], extra: Partial<Track> = {}): Track => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips: [...clips].sort((a, b) => a.startSec - b.startSec), ...extra });
function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}
const D = (tracks: Track[], magnet = false): TimelineDoc => deepFreeze({ schemaVersion: 2 as const, id: "t", projectId: "p", name: "T", fps: 30, width: 1080, height: 1920, tracks, markers: [], settings: { ...DEFAULT_SETTINGS, magnet }, createdAt: 0, updatedAt: 0 });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return undefined;
  } catch (e) {
    if (e instanceof TimelineOpError) return e.code;
    throw e;
  }
};

describe("makeCompound", () => {
  const doc = D([trk("v2", "video", [mk("video", "X", 2, 0, 3)]), trk("main", "video", [mk("video", "A", 0, 0, 2), mk("video", "B", 2, 0, 4)], { main: true }), trk("a1", "audio", [mk("audio", "P", 1, 0, 5)])]);
  it("folds the clips into one compound on the topmost involved video track, starts relative to the earliest, spanning to the last end; the originals leave; the input is untouched", () => {
    const { doc: out, clipId } = makeCompound(doc, ["X", "B", "P"]);
    const hit = findClip(out, clipId)!;
    expect(hit.track.id).toBe("v2");
    expect(hit.clip).toMatchObject({ kind: "compound", startSec: 1, inSec: 0, outSec: 5, sourceDurationSec: 5, name: "Compound 1", speed: 1 });
    expect(hit.clip.compound!.tracks.map((t) => [t.id, t.kind, t.clips.map((c) => [c.id, c.startSec])])).toEqual([
      ["v2", "video", [["X", 1]]],
      ["main", "video", [["B", 1]]],
      ["a1", "audio", [["P", 0]]],
    ]);
    expect(hit.clip.compound!.tracks.every((t) => !t.main && !t.locked)).toBe(true);
    for (const id of ["X", "B", "P"]) expect(findClip(out, id)).toBeNull();
    expect(findClip(out, "A")).not.toBeNull();
    expect(allClipsDeep(out).map((c) => c.id).sort()).toEqual(["A", "B", "P", "X", clipId].sort());
    expect(clipView(hit.track, hit.clip).compoundClips).toBe(3);
  });
  it("one clip is enough; a locked track refuses; an unknown id is NOT_FOUND", () => {
    expect(makeCompound(doc, ["A"], "Intro").clipId.startsWith("cmp_")).toBe(true);
    expect(findClip(makeCompound(doc, ["A"], "Intro").doc, "A")).toBeNull();
    expect(codeOf(() => makeCompound(D([trk("main", "video", [mk("video", "A", 0, 0, 2)], { main: true, locked: true })]), ["A"]))).toBe("LOCKED");
    expect(codeOf(() => makeCompound(doc, ["zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => makeCompound(doc, []))).toBe("BAD_PARAMS");
  });
  it("plays its nested content: the resolver reports the nested clips at the compound's source second, faded by the compound's opacity", () => {
    const { doc: out, clipId } = makeCompound(doc, ["X", "B", "P"]);
    const at3 = resolveAt(out, 3); // 2 s into the compound → nested second 2: X (1→4) and B (1→5) and P (0→5)
    expect(at3.map((a) => [a.clip.id, a.sourceSec])).toEqual([
      ["P", 2],
      ["B", 1],
      ["X", 1],
    ]);
    expect(at3.every((a) => a.clip.id !== clipId)).toBe(true);
    const dim = { ...out, tracks: out.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, opacity: 0.5 } : c)) })) };
    expect(resolveAt(dim, 3).find((a) => a.clip.id === "X")?.props.opacity).toBe(0.5);
    expect(resolveAt(out, 0.5).map((a) => a.clip.id)).toEqual(["A"]); // before the compound: only A plays
  });
  it("moves, splits and duplicates as one clip; a duplicate's nested clips get fresh ids", () => {
    const { doc: out, clipId } = makeCompound(doc, ["X", "B"]);
    const moved = moveClip(out, clipId, { startSec: 10 });
    expect(findClip(moved, clipId)!.clip.startSec).toBe(10);
    expect(resolveAt(moved, 11).map((a) => a.clip.id).sort()).toEqual(["B", "X"]);
    const { splits } = splitAt(out, 4, [clipId]);
    expect(splits).toHaveLength(1);
    const { doc: dup, clipIds } = duplicateClips(out, [clipId]);
    const copy = findClip(dup, clipIds[0])!.clip;
    expect(copy.compound!.tracks.flatMap((t) => t.clips.map((c) => c.id))).not.toContain("X");
    expect(new Set(allClipsDeep(dup).map((c) => c.id)).size).toBe(allClipsDeep(dup).length);
  });
});

describe("explodeCompound", () => {
  it("restores the clips on their original tracks at the compound's place, or on new tracks when those are gone; the compound leaves", () => {
    const doc = D([trk("v2", "video", [mk("video", "X", 2, 0, 3)]), trk("main", "video", [mk("video", "A", 0, 0, 2), mk("video", "B", 2, 0, 4)], { main: true }), trk("a1", "audio", [mk("audio", "P", 1, 0, 5)])]);
    const { doc: folded, clipId } = makeCompound(doc, ["X", "B", "P"]);
    const moved = moveClip(folded, clipId, { startSec: 6 });
    const { doc: back, clipIds } = explodeCompound(moved, clipId);
    expect(clipIds.sort()).toEqual(["B", "P", "X"]);
    expect(findClip(back, clipId)).toBeNull();
    expect(findClip(back, "X")!.track.id).toBe("v2");
    expect(findClip(back, "X")!.clip.startSec).toBe(7); // 6 + (1 − 0)
    expect(findClip(back, "P")!.track.id).toBe("a1");
    expect(findClip(back, "P")!.clip.startSec).toBe(6);
    expect(findClip(back, "B")!.track.id).toBe("main");
    // a track that vanished meanwhile: the clip lands on a new track of that kind
    const noAudio = { ...moved, tracks: moved.tracks.filter((t) => t.id !== "a1") };
    const { doc: back2 } = explodeCompound(noAudio, clipId);
    expect(findClip(back2, "P")!.track.kind).toBe("audio");
    expect(codeOf(() => explodeCompound(doc, "A"))).toBe("BAD_PARAMS");
  });
});
