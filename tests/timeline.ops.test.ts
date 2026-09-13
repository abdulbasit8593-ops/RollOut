/**
 * FP2-4 — the timeline's pure editing operations (src/plugins/studio/timeline/ops.ts).
 * Every doc these tests hand to an op is DEEP-FROZEN, so any mutation of the
 * input throws (ES modules are strict): the "never mutate" rule is tested by
 * every test, not just the one named for it. The CapCut semantics pinned here:
 * the gapless magnet main track (insert by midpoint, relayout after every
 * change), free-placement overlay / audio tracks that never overlap (free-slot
 * search for drops, OVERLAP for moves), companions (group always, link while
 * linkage is on), locked tracks, trims that keep the end, splits that divide
 * source range and keyframes, ripple deletes, clipboard relative starts, the
 * track ordering rules, markers, keyframe merging, freeze frames.
 */
import { describe, expect, it } from "vitest";
import type { MediaHandle } from "../src/kernel/protocol/media";
import {
  DEFAULT_SETTINGS,
  DEFAULT_TEXT,
  IDENTITY_TRANSFORM,
  IMAGE_DEFAULT_SEC,
  MIN_CLIP_SEC,
  TEXT_DEFAULT_SEC,
  clipDuration,
  clipEnd,
  findClip,
  mainTrack,
  round,
  type Clip,
  type ClipKind,
  type Marker,
  type TimelineDoc,
  type TimelineSettings,
  type Track,
  type TrackKind,
} from "../src/plugins/studio/timeline/model";
import {
  MARKER_COLORS,
  TimelineOpError,
  addClip,
  addKeyframe,
  addMarker,
  addTrack,
  addTrackWithClips,
  kindFits,
  buildClip,
  copyClips,
  createDoc,
  deleteSide,
  detachAudio,
  duplicateClips,
  ensureTrack,
  freeSlotAfter,
  freezeFrame,
  groupClips,
  layoutMain,
  linkClips,
  migrateV1,
  moveClip,
  moveTrack,
  overlapsTrack,
  pasteClips,
  removeClips,
  removeKeyframe,
  removeMarker,
  removeTrack,
  setClipProps,
  setDocProps,
  setInOut,
  setKeyframe,
  setMarker,
  setSettings,
  setTrackProps,
  splitAt,
  trimClip,
  ungroupClips,
  unlinkClips,
} from "../src/plugins/studio/timeline/ops";

/* ------------------------------------------------------------------ helpers */

const H: MediaHandle = { src: "blob", key: "genvid:n1" };
const FRAME: MediaHandle = { src: "blob", key: "poster:genvid:n1" };

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

let seq = 0;
/** a clip at `start` playing source `inSec…outSec` at `speed`; video / audio carry a 10 s source unless `extra` says otherwise */
function mk(kind: ClipKind, start: number, inSec: number, outSec: number, speed = 1, extra: Partial<Clip> = {}): Clip {
  seq += 1;
  const id = extra.id ?? `${kind[0]}${seq}`;
  const base: Clip = {
    id,
    kind,
    name: extra.name ?? id,
    startSec: start,
    inSec,
    outSec,
    speed,
    volume: 1,
    muted: false,
    opacity: 1,
    transform: { ...IDENTITY_TRANSFORM },
    enabled: true,
    keyframes: [],
  };
  if (kind === "text") base.text = { ...DEFAULT_TEXT };
  else base.handle = H;
  if (kind === "video" || kind === "audio") base.sourceDurationSec = 10;
  return { ...base, ...extra };
}
const vid = (id: string, start: number, inSec: number, outSec: number, speed = 1, extra: Partial<Clip> = {}) => mk("video", start, inSec, outSec, speed, { id, ...extra });
const aud = (id: string, start: number, inSec: number, outSec: number, speed = 1, extra: Partial<Clip> = {}) => mk("audio", start, inSec, outSec, speed, { id, ...extra });
const img = (id: string, start: number, outSec: number, extra: Partial<Clip> = {}) => mk("image", start, 0, outSec, 1, { id, ...extra });
const txt = (id: string, start: number, outSec: number, extra: Partial<Clip> = {}) => mk("text", start, 0, outSec, 1, { id, ...extra });

function trk(id: string, kind: TrackKind, clips: Clip[], extra: Partial<Track> = {}): Track {
  return { id, kind, name: id, muted: false, hidden: false, locked: false, clips: [...clips].sort((a, b) => a.startSec - b.startSec), ...extra };
}

/** a frozen doc: overlay "v2" and text "t1" when given, the main track "main", audio "a1" (+ "a2" when given) */
function D(
  opts: { v2?: Clip[]; t1?: Clip[]; main?: Clip[]; a1?: Clip[]; a2?: Clip[]; settings?: Partial<TimelineSettings>; markers?: Marker[]; lock?: string[]; tracks?: Track[]; fps?: number } = {},
): TimelineDoc {
  const lock = new Set(opts.lock ?? []);
  const tracks = (
    opts.tracks ?? [
      ...(opts.v2 ? [trk("v2", "video", opts.v2)] : []),
      ...(opts.t1 ? [trk("t1", "text", opts.t1)] : []),
      trk("main", "video", opts.main ?? [], { main: true, name: "Main" }),
      trk("a1", "audio", opts.a1 ?? []),
      ...(opts.a2 ? [trk("a2", "audio", opts.a2)] : []),
    ]
  ).map((t) => (lock.has(t.id) ? { ...t, locked: true } : t));
  return deepFreeze({
    schemaVersion: 2,
    id: "tl1",
    projectId: "p1",
    name: "Test",
    fps: opts.fps ?? 30,
    width: 1080,
    height: 1920,
    tracks,
    markers: opts.markers ?? [],
    settings: { ...DEFAULT_SETTINGS, ...opts.settings },
    createdAt: 1,
    updatedAt: 1,
  });
}

const track = (doc: TimelineDoc, id: string): Track => {
  const t = doc.tracks.find((x) => x.id === id);
  if (!t) throw new Error(`test: no track ${id}`);
  return t;
};
const clip = (doc: TimelineDoc, id: string): Clip => {
  const hit = findClip(doc, id);
  if (!hit) throw new Error(`test: no clip ${id}`);
  return hit.clip;
};
const trackOf = (doc: TimelineDoc, clipId: string): string => {
  const hit = findClip(doc, clipId);
  if (!hit) throw new Error(`test: no clip ${clipId}`);
  return hit.track.id;
};
/** [id, start, end] per clip in track order */
const rows = (doc: TimelineDoc, trackId: string): [string, number, number][] => track(doc, trackId).clips.map((c) => [c.id, c.startSec, round(clipEnd(c))]);
const ids = (doc: TimelineDoc, trackId: string) => track(doc, trackId).clips.map((c) => c.id);

/** the op's error code, or undefined when it did not throw */
function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (e) {
    if (e instanceof TimelineOpError) return e.code;
    throw e;
  }
}

function assertSorted(doc: TimelineDoc): void {
  for (const t of doc.tracks) for (let i = 1; i < t.clips.length; i++) expect(t.clips[i - 1].startSec).toBeLessThanOrEqual(t.clips[i].startSec);
}

/* ------------------------------------------------------------------ documents */

describe("createDoc / migrateV1 / doc props", () => {
  it("createDoc makes exactly a main video track and one audio track with the defaults", () => {
    const doc = createDoc({ id: "t", projectId: "p", name: "New", now: 42 });
    expect(doc.schemaVersion).toBe(2);
    expect(doc.tracks.map((t) => [t.kind, t.name, !!t.main])).toEqual([
      ["video", "Main", true],
      ["audio", "Audio 1", false],
    ]);
    expect(doc.tracks.every((t) => t.clips.length === 0 && !t.locked && !t.muted && !t.hidden)).toBe(true);
    expect(doc.fps).toBe(30);
    expect([doc.width, doc.height]).toEqual([1080, 1920]);
    expect(doc.settings).toEqual(DEFAULT_SETTINGS);
    expect(doc.markers).toEqual([]);
    expect([doc.createdAt, doc.updatedAt]).toEqual([42, 42]);
    expect(createDoc({ id: "t", projectId: "p", name: "N", now: 1, fps: 60, width: 1920, height: 1080 })).toMatchObject({ fps: 60, width: 1920, height: 1080 });
    expect(codeOf(() => createDoc({ id: "t", projectId: "p", name: "N", now: 1, fps: 0 }))).toBe("BAD_PARAMS");
  });

  it("migrateV1 lays the v1 clips contiguously on one main track and adds an empty audio track", () => {
    const doc = migrateV1({
      id: "s1",
      projectId: "p",
      name: "Seq",
      createdAt: 5,
      updatedAt: 9,
      clips: [
        { handle: H, name: "one", durationSec: 4, requested: false, nodeId: "n1", posterKey: "pk" },
        { handle: H, name: "two", durationSec: 6, requested: true, in: 1, out: 3 },
        { handle: H, name: "three", requested: false }, // no length known → 5 s
        { handle: H, name: "bad", durationSec: 2, requested: false, in: 5, out: 1 }, // out < in → sanitised to the whole source
      ],
    });
    expect(doc.schemaVersion).toBe(2);
    expect([doc.id, doc.projectId, doc.name, doc.createdAt, doc.updatedAt]).toEqual(["s1", "p", "Seq", 5, 9]);
    const main = mainTrack(doc)!;
    expect(main.name).toBe("Main");
    expect(main.clips.map((c) => [c.name, c.kind, c.startSec, c.inSec, c.outSec, c.sourceDurationSec])).toEqual([
      ["one", "video", 0, 0, 4, 4],
      ["two", "video", 4, 1, 3, 6],
      ["three", "video", 6, 0, 5, undefined],
      ["bad", "video", 11, 0, 2, 2],
    ]);
    expect(main.clips[0]).toMatchObject({ nodeId: "n1", posterKey: "pk", speed: 1, volume: 1, muted: false, opacity: 1, enabled: true, keyframes: [] });
    expect(main.clips[1].requested).toBe(true);
    expect(main.clips[0].requested).toBeUndefined();
    expect(doc.tracks.map((t) => [t.kind, t.name])).toEqual([
      ["video", "Main"],
      ["audio", "Audio 1"],
    ]);
    expect(doc.settings.magnet).toBe(true);
  });

  it("setDocProps validates fps 1..120, sizes 16..8192 and the name", () => {
    const doc = D();
    expect(setDocProps(doc, { name: " Cut ", fps: 24, width: 720, height: 1280 })).toMatchObject({ name: "Cut", fps: 24, width: 720, height: 1280 });
    expect(codeOf(() => setDocProps(doc, { fps: 121 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setDocProps(doc, { width: 8 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setDocProps(doc, { height: 9000 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setDocProps(doc, { name: "  " }))).toBe("BAD_PARAMS");
  });

  it("setInOut sets, validates and clears the ruler range", () => {
    const doc = D();
    const both = setInOut(doc, { inSec: 1, outSec: 4 });
    expect([both.inSec, both.outSec]).toEqual([1, 4]);
    const cleared = setInOut(both, { inSec: null });
    expect("inSec" in cleared).toBe(false);
    expect(cleared.outSec).toBe(4);
    expect(setInOut(both, { outSec: null }).outSec).toBeUndefined();
    expect(codeOf(() => setInOut(doc, { inSec: 4, outSec: 4 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setInOut(both, { inSec: 5 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setInOut(doc, { inSec: -1 }))).toBe("BAD_PARAMS");
  });

  it("setSettings merges, rejects unknown keys and re-lays the main track when the magnet turns on", () => {
    const doc = D({ settings: { magnet: false }, main: [vid("A", 0, 0, 2), vid("B", 5, 0, 2)] });
    const off = setSettings(doc, { linkage: false });
    expect(off.settings).toEqual({ ...DEFAULT_SETTINGS, magnet: false, linkage: false });
    expect(rows(off, "main")).toEqual([
      ["A", 0, 2],
      ["B", 5, 7],
    ]);
    const on = setSettings(doc, { magnet: true });
    expect(on.settings.magnet).toBe(true);
    expect(rows(on, "main")).toEqual([
      ["A", 0, 2],
      ["B", 2, 4],
    ]);
    expect(codeOf(() => setSettings(doc, { bogus: true } as unknown as Partial<TimelineSettings>))).toBe("BAD_PARAMS");
  });

  it("layoutMain keeps the order of ties and is idempotent", () => {
    const doc = D({ settings: { magnet: false }, main: [vid("B", 3, 0, 1), vid("A", 3, 0, 2), vid("C", 9, 0, 1)] });
    const laid = layoutMain(doc);
    expect(rows(laid, "main")).toEqual([
      ["B", 0, 1],
      ["A", 1, 3],
      ["C", 3, 4],
    ]);
    expect(rows(layoutMain(laid), "main")).toEqual(rows(laid, "main"));
  });
});

/* ------------------------------------------------------------------ buildClip */

describe("buildClip", () => {
  it("fills the defaults per kind", () => {
    const v = buildClip({ kind: "video", name: "v", handle: H, sourceDurationSec: 8 });
    expect(v).toMatchObject({ kind: "video", inSec: 0, outSec: 8, sourceDurationSec: 8, speed: 1, volume: 1, muted: false, opacity: 1, transform: IDENTITY_TRANSFORM, enabled: true, keyframes: [], startSec: 0 });
    expect(v.id.startsWith("clip_")).toBe(true);
    expect("text" in v).toBe(false);
    expect(buildClip({ kind: "video", name: "v", handle: H }).outSec).toBe(5); // unknown length → 5 s
    expect(buildClip({ kind: "video", name: "v", handle: H, sourceDurationSec: 8, outSec: 20 }).outSec).toBe(8); // clamped to the source
    expect(buildClip({ kind: "video", name: "v", handle: H, sourceDurationSec: 8, inSec: 2, outSec: 6, speed: 2, volume: 0.5, opacity: 0.4, transform: { scale: 2 } })).toMatchObject({
      inSec: 2,
      outSec: 6,
      speed: 2,
      volume: 0.5,
      opacity: 0.4,
      transform: { ...IDENTITY_TRANSFORM, scale: 2 },
    });
    const i = buildClip({ kind: "image", name: "i", handle: H, speed: 3, sourceDurationSec: 99 });
    expect(i).toMatchObject({ inSec: 0, outSec: IMAGE_DEFAULT_SEC, speed: 1 });
    expect(i.sourceDurationSec).toBeUndefined();
    const t = buildClip({ kind: "text", name: "t", text: { content: "Hi", size: 40 } });
    expect(t).toMatchObject({ inSec: 0, outSec: TEXT_DEFAULT_SEC, speed: 1, text: { ...DEFAULT_TEXT, content: "Hi", size: 40 } });
    expect(t.handle).toBeUndefined();
    expect(buildClip({ kind: "image", name: "i", handle: H, outSec: 1.5 }).outSec).toBe(1.5);
  });

  it("validates the minimum length, the speed range, the handle and the name", () => {
    expect(codeOf(() => buildClip({ kind: "video", name: "v", handle: H, inSec: 4, outSec: 4.01 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "video", name: "v", handle: H, speed: 0 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "video", name: "v", handle: H, speed: 101 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "video", name: "v" }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "video", name: "", handle: H }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "video", name: "v", handle: H, volume: 3 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => buildClip({ kind: "text", name: "t", text: { size: 1 } }))).toBe("BAD_PARAMS");
    expect(buildClip({ kind: "video", name: "v", handle: H, speed: MIN_CLIP_SEC * 2 }).speed).toBe(0.1);
  });
});

/* ------------------------------------------------------------------ tracks */

describe("tracks", () => {
  it("addTrackWithClips (a Media drop): a NEW track at the index with the clips from atSec one after another; as audio the video's sound goes on", () => {
    const doc = D();
    const clipIn = (name: string, len: number) => ({ kind: "video" as const, name, handle: { src: "blob" as const, key: `k-${name}` }, sourceDurationSec: 10, outSec: len });
    const v = addTrackWithClips(doc, "video", [clipIn("a", 4), clipIn("b", 2)], 3, { index: 0 });
    expect(v.doc.tracks[0].id).toBe(v.trackId);
    expect(v.doc.tracks[0].kind).toBe("video");
    expect(v.doc.tracks[0].clips.map((c) => [c.startSec, round(clipEnd(c))])).toEqual([[3, 7], [7, 9]]);
    expect(v.clipIds).toHaveLength(2);
    const a = addTrackWithClips(doc, "audio", [clipIn("a", 4)], 1.5);
    const t = a.doc.tracks[a.doc.tracks.length - 1];
    expect(t.kind).toBe("audio");
    expect(t.clips[0]).toMatchObject({ kind: "audio", startSec: 1.5, name: "a · audio" });
    expect(codeOf(() => addTrackWithClips(doc, "video", [], 0))).toBe("BAD_PARAMS");
    expect(codeOf(() => addTrackWithClips(doc, "video", [clipIn("a", 4)], 0, { index: 99 }))).toBe("BAD_PARAMS");
  });

  it("an audio clip fits a video track too (black picture, sound only); a track height is clamped to 24…240", () => {
    expect(kindFits("video", "audio")).toBe(true);
    expect(kindFits("audio", "video")).toBe(false);
    expect(kindFits("text", "audio")).toBe(false);
    const doc = D();
    const main = doc.tracks.find((t) => t.main)!;
    const onVideo = addClip(doc, main.id, { kind: "audio", name: "voice", handle: { src: "blob", key: "k-voice" }, sourceDurationSec: 10, outSec: 3 }, 0);
    expect(track(onVideo.doc, main.id).clips.some((c) => c.kind === "audio")).toBe(true);
    expect(setTrackProps(doc, main.id, { height: 90 }).tracks.find((t) => t.main)?.height).toBe(90);
    expect(codeOf(() => setTrackProps(doc, main.id, { height: 10 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setTrackProps(doc, main.id, { height: 999 }))).toBe("BAD_PARAMS");
  });

  it("addTrack: video / text go above the main track (index 0 by default), audio below (the end), with counted names", () => {
    const doc = D();
    const v = addTrack(doc, "video");
    expect(v.doc.tracks.map((t) => t.name)).toEqual(["Video 2", "Main", "a1"]);
    expect(v.doc.tracks[0].id).toBe(v.trackId);
    const t = addTrack(v.doc, "text");
    expect(t.doc.tracks.map((t) => t.name)).toEqual(["Text 1", "Video 2", "Main", "a1"]);
    const a = addTrack(t.doc, "audio");
    expect(a.doc.tracks.map((t) => t.name)).toEqual(["Text 1", "Video 2", "Main", "a1", "Audio 2"]);
    const justAbove = addTrack(a.doc, "video", { name: "Fx", index: 2 });
    expect(justAbove.doc.tracks.map((t) => t.name)).toEqual(["Text 1", "Video 2", "Fx", "Main", "a1", "Audio 2"]);
    const between = addTrack(a.doc, "audio", { index: 3 });
    expect(between.doc.tracks.map((t) => t.name)).toEqual(["Text 1", "Video 2", "Main", "Audio 3", "a1", "Audio 2"]);
    expect(codeOf(() => addTrack(a.doc, "video", { index: 3 }))).toBe("BAD_PARAMS"); // below the main track
    expect(codeOf(() => addTrack(a.doc, "audio", { index: 2 }))).toBe("BAD_PARAMS"); // above it
    expect(codeOf(() => addTrack(a.doc, "audio", { index: 1.5 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addTrack(doc, "video", { name: " " }))).toBe("BAD_PARAMS");
    expect(a.doc.tracks[4]).toMatchObject({ kind: "audio", muted: false, hidden: false, locked: false, clips: [] });
    expect("main" in a.doc.tracks[4]).toBe(false);
  });

  it("ensureTrack returns the first non-main track of the kind or adds one", () => {
    const bare = D();
    const v = ensureTrack(bare, "video");
    expect(v.doc).not.toBe(bare);
    expect(v.doc.tracks[0]).toMatchObject({ id: v.trackId, kind: "video", name: "Video 2" });
    const again = ensureTrack(v.doc, "video");
    expect(again.trackId).toBe(v.trackId);
    expect(again.doc.tracks).toHaveLength(v.doc.tracks.length);
    expect(ensureTrack(bare, "audio").trackId).toBe("a1");
    const t = ensureTrack(bare, "text");
    expect(t.doc.tracks[0]).toMatchObject({ id: t.trackId, kind: "text", name: "Text 1" });
    const noAudio = D({ tracks: [trk("main", "video", [], { main: true })] });
    const a = ensureTrack(noAudio, "audio");
    expect(a.doc.tracks.map((t) => t.name)).toEqual(["main", "Audio 1"]);
  });

  it("removeTrack refuses the main track, takes the clips with it, and honours the lock", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2)], lock: ["a1"] });
    expect(codeOf(() => removeTrack(doc, "main"))).toBe("BAD_PARAMS");
    expect(codeOf(() => removeTrack(doc, "nope"))).toBe("NOT_FOUND");
    expect(codeOf(() => removeTrack(doc, "a1"))).toBe("LOCKED");
    const out = removeTrack(doc, "v2");
    expect(out.tracks.map((t) => t.id)).toEqual(["main", "a1"]);
    expect(findClip(out, "X")).toBeNull();
  });

  it("setTrackProps renames, mutes, hides, locks — and unlocks a locked track", () => {
    const doc = D({ lock: ["v2"], v2: [] });
    const out = setTrackProps(doc, "a1", { name: " Music ", muted: true, hidden: true, locked: true });
    expect(track(out, "a1")).toMatchObject({ name: "Music", muted: true, hidden: true, locked: true });
    expect(track(setTrackProps(doc, "v2", { locked: false }), "v2").locked).toBe(false);
    expect(codeOf(() => setTrackProps(doc, "v2", { name: "" }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setTrackProps(doc, "zz", { muted: true }))).toBe("NOT_FOUND");
  });

  it("moveTrack keeps video / text above the main track and audio below", () => {
    const doc = D({ tracks: [trk("v2", "video", []), trk("v3", "video", []), trk("main", "video", [], { main: true }), trk("a1", "audio", []), trk("a2", "audio", [])] });
    expect(moveTrack(doc, "v2", 1).tracks.map((t) => t.id)).toEqual(["v3", "v2", "main", "a1", "a2"]);
    expect(moveTrack(doc, "v3", 0).tracks.map((t) => t.id)).toEqual(["v3", "v2", "main", "a1", "a2"]);
    expect(moveTrack(doc, "a2", 3).tracks.map((t) => t.id)).toEqual(["v2", "v3", "main", "a2", "a1"]);
    expect(codeOf(() => moveTrack(doc, "v2", 2))).toBe("BAD_PARAMS"); // would land below the main track
    expect(codeOf(() => moveTrack(doc, "a1", 0))).toBe("BAD_PARAMS");
    expect(codeOf(() => moveTrack(doc, "main", 0))).toBe("BAD_PARAMS");
    expect(codeOf(() => moveTrack(doc, "v2", 9))).toBe("BAD_PARAMS");
    expect(codeOf(() => moveTrack(doc, "nope", 0))).toBe("NOT_FOUND");
  });
});

/* ------------------------------------------------------------------ addClip */

describe("addClip", () => {
  const input = (name: string, len: number) => ({ kind: "video" as const, name, handle: H, sourceDurationSec: 10, outSec: len });

  it("on the magnet main track inserts by position (after every clip whose midpoint is before atSec) and re-lays", () => {
    const doc = D({ main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2)] });
    const mid = addClip(doc, "main", input("C", 1), 2.5); // A's midpoint 1 < 2.5, B's 3 is not
    expect(rows(mid.doc, "main")).toEqual([
      ["A", 0, 2],
      [mid.clipId, 2, 3],
      ["B", 3, 5],
    ]);
    const first = addClip(doc, "main", input("C", 1), 0);
    expect(ids(first.doc, "main")).toEqual([first.clipId, "A", "B"]);
    const atMid = addClip(doc, "main", input("C", 1), 3); // exactly B's midpoint → still before B
    expect(ids(atMid.doc, "main")).toEqual(["A", atMid.clipId, "B"]);
    const past = addClip(doc, "main", input("C", 1), 3.001);
    expect(ids(past.doc, "main")).toEqual(["A", "B", past.clipId]);
    const end = addClip(doc, "main", input("C", 1)); // default: the track's end
    expect(rows(end.doc, "main")[2]).toEqual([end.clipId, 4, 5]);
    expect(clip(end.doc, end.clipId)).toMatchObject({ name: "C", kind: "video", inSec: 0, outSec: 1 });
    assertSorted(end.doc);
  });

  it("with the magnet off the main track behaves like an overlay (free slot, no relayout)", () => {
    const doc = D({ settings: { magnet: false }, main: [vid("A", 0, 0, 2), vid("B", 5, 0, 2)] });
    const out = addClip(doc, "main", input("C", 1), 1.5);
    expect(rows(out.doc, "main")).toEqual([
      ["A", 0, 2],
      [out.clipId, 2, 3],
      ["B", 5, 7],
    ]);
  });

  it("on an overlay finds the nearest free slot at or after atSec", () => {
    const doc = D({ v2: [vid("X", 1, 0, 2)] });
    expect(clip(addClip(doc, "v2", input("C", 1), 2).doc, "X").startSec).toBe(1);
    const slid = addClip(doc, "v2", input("C", 1), 2);
    expect(clip(slid.doc, slid.clipId).startSec).toBe(3); // X occupies 1…3
    const fits = addClip(doc, "v2", input("C", 1), 0);
    expect(clip(fits.doc, fits.clipId).startSec).toBe(0); // 0…1 fits before X
    const tooLong = addClip(doc, "v2", input("C", 2), 0);
    expect(clip(tooLong.doc, tooLong.clipId).startSec).toBe(3); // 0…2 would hit X → after it
    const end = addClip(doc, "v2", input("C", 2));
    expect(clip(end.doc, end.clipId).startSec).toBe(3);
    expect(rows(D({ a1: [aud("P", 0, 0, 4)] }), "a1")).toEqual([["P", 0, 4]]);
  });

  it("checks the clip kind against the track kind, the lock and the track id", () => {
    const doc = D({ v2: [], t1: [], lock: ["v2"] });
    expect(codeOf(() => addClip(doc, "a1", input("C", 1)))).toBe("BAD_PARAMS");
    expect(codeOf(() => addClip(doc, "main", { kind: "audio", name: "a", handle: H }))).toBeUndefined(); // 2026-09-13: an audio clip may sit on a video track (black picture, sound only)
    expect(codeOf(() => addClip(doc, "t1", { kind: "image", name: "i", handle: H }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addClip(doc, "main", { kind: "text", name: "t" }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addClip(doc, "v2", input("C", 1)))).toBe("LOCKED");
    expect(codeOf(() => addClip(doc, "zz", input("C", 1)))).toBe("NOT_FOUND");
    expect(codeOf(() => addClip(doc, "main", input("C", 1), -1))).toBe("BAD_PARAMS");
    const t = addClip(doc, "t1", { kind: "text", name: "t", text: { content: "Hey" } });
    expect(clip(t.doc, t.clipId).text?.content).toBe("Hey");
    const i = addClip(doc, "main", { kind: "image", name: "i", handle: H });
    expect(rows(i.doc, "main")).toEqual([[i.clipId, 0, 3]]);
  });
});

/* ------------------------------------------------------------------ moveClip */

describe("moveClip", () => {
  it("reorders the magnet main track by the new start's position and re-lays", () => {
    const doc = D({ main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2), vid("C", 4, 0, 2)] });
    expect(rows(moveClip(doc, "A", { startSec: 5.5 }), "main")).toEqual([
      ["B", 0, 2],
      ["C", 2, 4],
      ["A", 4, 6],
    ]);
    expect(ids(moveClip(doc, "C", { startSec: 0 }), "main")).toEqual(["C", "A", "B"]);
    expect(ids(moveClip(doc, "A", { startSec: 3 }), "main")).toEqual(["A", "B", "C"]); // B's midpoint is 3 → not past it
    expect(ids(moveClip(doc, "A", { startSec: 3.001 }), "main")).toEqual(["B", "A", "C"]);
    expect(ids(moveClip(doc, "C", { startSec: 1.5 }), "main")).toEqual(["A", "C", "B"]);
  });

  it("a collision on an overlay track bubbles UP: the track above with room, else a new track above (2026-09-13); an exact fit stays", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2), vid("Y", 3, 0, 2)] });
    const up = moveClip(doc, "X", { startSec: 2 }); // v2 is the top track: a new video track appears above it with X
    expect(up.tracks[0].kind).toBe("video");
    expect(up.tracks[0].id).not.toBe("v2");
    expect(rows(up, up.tracks[0].id)).toEqual([["X", 2, 4]]);
    expect(rows(up, "v2")).toEqual([["Y", 3, 5]]);
    const withRoom = moveClip(up, "Y", { startSec: 3 }); // Y onto its own lane at its own place: no overlap, stays
    expect(rows(withRoom, "v2")).toEqual([["Y", 3, 5]]);
    const toAbove = moveClip(up, "Y", { startSec: 5 }); // no overlap → stays on v2
    expect(rows(toAbove, "v2")).toEqual([["Y", 5, 7]]);
    const bubbled = moveClip(up, "Y", { startSec: 2, trackId: up.tracks[0].id }); // onto X's lane at X's time → the new track above has room? none above → another new track
    expect(bubbled.tracks[0].id).not.toBe(up.tracks[0].id);
    expect(rows(bubbled, bubbled.tracks[0].id)).toEqual([["Y", 2, 4]]);
    expect(rows(moveClip(doc, "X", { startSec: 1 }), "v2")).toEqual([
      ["X", 1, 3],
      ["Y", 3, 5],
    ]);
    expect(rows(moveClip(doc, "X", { startSec: 5 }), "v2")).toEqual([
      ["Y", 3, 5],
      ["X", 5, 7],
    ]);
    expect(rows(moveClip(D({ settings: { magnet: false }, main: [vid("A", 0, 0, 2), vid("B", 5, 0, 2)] }), "A", { startSec: 2 }), "main")).toEqual([
      ["A", 2, 4],
      ["B", 5, 7],
    ]);
    expect(codeOf(() => moveClip(D({ settings: { magnet: false }, main: [vid("A", 0, 0, 2), vid("B", 5, 0, 2)] }), "A", { startSec: 4 }))).toBe("OVERLAP");
  });

  it("moves group companions by the same delta on their own tracks — all or nothing", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2, 1, { groupId: "g" })], a1: [aud("P", 0, 0, 2, 1, { groupId: "g" }), aud("Q", 8, 0, 2)] });
    const out = moveClip(doc, "X", { startSec: 5 });
    expect(rows(out, "v2")).toEqual([["X", 5, 7]]);
    expect(rows(out, "a1")).toEqual([
      ["P", 5, 7],
      ["Q", 8, 10],
    ]);
    expect(codeOf(() => moveClip(doc, "X", { startSec: 7 }))).toBe("OVERLAP"); // P would hit Q
    const pUp = moveClip(doc, "P", { startSec: 7 }); // 2026-09-13: the MOVER bubbles up (a new audio track above a1 with room); the companion X follows on v2
    expect(pUp.tracks.find((t) => t.kind === "audio" && t.id !== "a1")?.clips.map((c) => [c.id, c.startSec])).toEqual([["P", 7]]);
    expect(rows(pUp, "v2")).toEqual([["X", 7, 9]]);
    expect(codeOf(() => moveClip(D({ v2: [vid("X", 1, 0, 2, 1, { groupId: "g" })], a1: [aud("P", 0, 0, 2, 1, { groupId: "g" })] }), "X", { startSec: 0 }))).toBe("BAD_PARAMS"); // P before 0
    const lockedCompanion = D({ v2: [vid("X", 0, 0, 2, 1, { groupId: "g" })], a1: [aud("P", 0, 0, 2, 1, { groupId: "g" })], lock: ["a1"] });
    expect(codeOf(() => moveClip(lockedCompanion, "X", { startSec: 5 }))).toBe("LOCKED");
  });

  it("moves linked companions only while linkage is on", () => {
    const build = (linkage: boolean) => D({ settings: { linkage }, v2: [vid("X", 0, 0, 2, 1, { linkId: "l" })], a1: [aud("P", 0, 0, 2, 1, { linkId: "l" })] });
    const on = moveClip(build(true), "X", { startSec: 4 });
    expect(clip(on, "P").startSec).toBe(4);
    const off = moveClip(build(false), "X", { startSec: 4 });
    expect(clip(off, "X").startSec).toBe(4);
    expect(clip(off, "P").startSec).toBe(0);
  });

  it("companions of a magnet main clip follow where it actually lands, not where it was asked to go", () => {
    const doc = D({ main: [vid("A", 0, 0, 2, 1, { linkId: "l" }), vid("B", 2, 0, 2)], a1: [aud("P", 0, 0, 2, 1, { linkId: "l" })] });
    const reordered = moveClip(doc, "A", { startSec: 5.5 }); // A goes after B → lands at 2, not 5.5
    expect(rows(reordered, "main")).toEqual([
      ["B", 0, 2],
      ["A", 2, 4],
    ]);
    expect(clip(reordered, "P").startSec).toBe(2);
    const snappedBack = moveClip(doc, "A", { startSec: 0.5 }); // still first → A stays at 0 and so does P
    expect(clip(snappedBack, "A").startSec).toBe(0);
    expect(clip(snappedBack, "P").startSec).toBe(0);
    const blocked = D({ main: [vid("A", 0, 0, 2, 1, { linkId: "l" }), vid("B", 2, 0, 2)], a1: [aud("P", 0, 0, 2, 1, { linkId: "l" }), aud("Q", 3, 0, 2)] });
    expect(codeOf(() => moveClip(blocked, "A", { startSec: 5.5 }))).toBe("OVERLAP"); // P at 2…4 would hit Q
  });

  it("changes track when the kinds fit; leaving the magnet main track closes the gap", () => {
    const doc = D({ v2: [vid("X", 1, 0, 1)], main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2)] });
    const toMain = moveClip(doc, "X", { trackId: "main", startSec: 1.5 });
    expect(rows(toMain, "main")).toEqual([
      ["A", 0, 2],
      ["X", 2, 3],
      ["B", 3, 5],
    ]);
    expect(track(toMain, "v2").clips).toEqual([]);
    const toOverlay = moveClip(doc, "A", { trackId: "v2", startSec: 4 });
    expect(rows(toOverlay, "main")).toEqual([["B", 0, 2]]);
    expect(rows(toOverlay, "v2")).toEqual([
      ["X", 1, 2],
      ["A", 4, 6],
    ]);
    const bubbled = moveClip(doc, "A", { trackId: "v2", startSec: 0.5 }); // 2026-09-13: X is in the way on v2 → A goes to a NEW video track above v2
    expect(bubbled.tracks[0].id).not.toBe("v2");
    expect(rows(bubbled, bubbled.tracks[0].id)).toEqual([["A", 0.5, 2.5]]);
    expect(rows(bubbled, "v2")).toEqual([["X", 1, 2]]);
    expect(codeOf(() => moveClip(doc, "A", { trackId: "a1", startSec: 0 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => moveClip(doc, "A", { trackId: "zz", startSec: 0 }))).toBe("NOT_FOUND");
    expect(codeOf(() => moveClip(doc, "zz", { startSec: 0 }))).toBe("NOT_FOUND");
    expect(codeOf(() => moveClip(doc, "A", { startSec: -1 }))).toBe("BAD_PARAMS");
  });

  it("refuses to move a clip on a locked track or onto one", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2)], main: [vid("A", 0, 0, 2)], lock: ["v2"] });
    expect(codeOf(() => moveClip(doc, "X", { startSec: 5 }))).toBe("LOCKED");
    expect(codeOf(() => moveClip(doc, "A", { trackId: "v2", startSec: 5 }))).toBe("LOCKED");
  });
});

/* ------------------------------------------------------------------ trimClip */

describe("trimClip", () => {
  it("an in-point change keeps the clip's end on an overlay; an out-point change keeps the start", () => {
    const doc = D({ v2: [vid("X", 2, 0, 4)] });
    const inner = trimClip(doc, "X", { inSec: 1 });
    expect(clip(inner, "X")).toMatchObject({ startSec: 3, inSec: 1, outSec: 4 });
    expect(round(clipEnd(clip(inner, "X")))).toBe(6);
    const outer = trimClip(doc, "X", { outSec: 3 });
    expect(clip(outer, "X")).toMatchObject({ startSec: 2, inSec: 0, outSec: 3 });
    const fast = trimClip(D({ v2: [vid("X", 4, 0, 4, 2)] }), "X", { inSec: 2 }); // 2 source seconds = 1 timeline second at 2×
    expect(clip(fast, "X")).toMatchObject({ startSec: 5, inSec: 2, outSec: 4 });
    const both = trimClip(doc, "X", { inSec: 1, outSec: 3 });
    expect(clip(both, "X")).toMatchObject({ startSec: 3, inSec: 1, outSec: 3 });
  });

  it("clamps to the source and the minimum length, and never slides the start below 0", () => {
    const doc = D({ v2: [vid("X", 2, 0, 4)] }); // source 10 s
    expect(clip(trimClip(doc, "X", { outSec: 20 }), "X").outSec).toBe(10);
    expect(clip(trimClip(doc, "X", { inSec: 9 }), "X").inSec).toBe(round(4 - MIN_CLIP_SEC));
    expect(clip(trimClip(doc, "X", { outSec: -3 }), "X").outSec).toBe(round(MIN_CLIP_SEC));
    expect(codeOf(() => trimClip(doc, "X", { inSec: 3, outSec: 3.01 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => trimClip(doc, "X", {}))).toBe("BAD_PARAMS");
    const late = trimClip(D({ v2: [vid("X", 1, 3, 5)] }), "X", { inSec: 0 }); // only 1 s of room before 0
    expect(clip(late, "X")).toMatchObject({ startSec: 0, inSec: 2, outSec: 5 });
    const unknownLength = trimClip(D({ v2: [vid("X", 0, 0, 4, 1, { sourceDurationSec: undefined })] }), "X", { outSec: 50 });
    expect(clip(unknownLength, "X").outSec).toBe(50);
  });

  it("drops keyframes outside the new range and re-bases the rest", () => {
    const keyframes = [
      { id: "k1", atSec: 0.5, props: { opacity: 0.2 } },
      { id: "k2", atSec: 2.5, props: { opacity: 0.8 } },
      { id: "k3", atSec: 3.5, props: { scale: 2 } },
    ];
    const doc = D({ v2: [vid("X", 2, 0, 4, 1, { keyframes })] });
    expect(clip(trimClip(doc, "X", { inSec: 1 }), "X").keyframes).toEqual([
      { id: "k2", atSec: 1.5, props: { opacity: 0.8 } },
      { id: "k3", atSec: 2.5, props: { scale: 2 } },
    ]);
    expect(clip(trimClip(doc, "X", { outSec: 3 }), "X").keyframes.map((k) => k.id)).toEqual(["k1", "k2"]);
  });

  it("on the magnet main track the layout decides the start; an overlay collision is OVERLAP", () => {
    const main = D({ main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2), vid("C", 4, 0, 2)] });
    expect(rows(trimClip(main, "B", { inSec: 1 }), "main")).toEqual([
      ["A", 0, 2],
      ["B", 2, 3],
      ["C", 3, 5],
    ]);
    expect(rows(trimClip(main, "A", { outSec: 4 }), "main")).toEqual([
      ["A", 0, 4],
      ["B", 4, 6],
      ["C", 6, 8],
    ]);
    const overlay = D({ v2: [vid("X", 0, 0, 2), vid("Y", 2, 0, 2)] });
    expect(codeOf(() => trimClip(overlay, "X", { outSec: 3 }))).toBe("OVERLAP");
    expect(codeOf(() => trimClip(overlay, "Y", { inSec: 0.5 }))).toBeUndefined(); // shortens Y from the left: 2.5…4
    expect(codeOf(() => trimClip(D({ v2: [vid("X", 0, 0, 2.5), vid("Y", 3, 1, 3)] }), "Y", { inSec: 0 }))).toBe("OVERLAP"); // Y would grow left to 2, into X (0…2.5)
    expect(codeOf(() => trimClip(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), "X", { outSec: 1 }))).toBe("LOCKED");
    expect(codeOf(() => trimClip(overlay, "zz", { outSec: 1 }))).toBe("NOT_FOUND");
  });

  it("an image or text clip has no source: the in-edit drags the left edge (negative extends) and inSec stays 0", () => {
    const doc = D({ v2: [img("I", 2, 3)] });
    expect(clip(trimClip(doc, "I", { inSec: 1 }), "I")).toMatchObject({ startSec: 3, inSec: 0, outSec: 2 });
    expect(clip(trimClip(doc, "I", { inSec: -1 }), "I")).toMatchObject({ startSec: 1, inSec: 0, outSec: 4 });
    expect(clip(trimClip(doc, "I", { outSec: 9 }), "I")).toMatchObject({ startSec: 2, inSec: 0, outSec: 9 });
    const text = D({ t1: [txt("T", 5, 3)] });
    expect(clip(trimClip(text, "T", { inSec: -9 }), "T")).toMatchObject({ startSec: 0, inSec: 0, outSec: 8 }); // clamped at the timeline start
  });
});

/* ------------------------------------------------------------------ splitAt */

describe("splitAt", () => {
  it("divides the source range and the keyframes; the head keeps id / name / transitionIn, the tail is new", () => {
    const keyframes = [
      { id: "k1", atSec: 0.5, props: { opacity: 0.2 } },
      { id: "k2", atSec: 1.5, props: { opacity: 0.8 } },
    ];
    const doc = D({ v2: [vid("X", 1, 2, 6, 2, { name: "Shot", keyframes, groupId: "g", linkId: "l", transitionIn: { kind: "crossfade", durationSec: 0.5 } })] });
    const { doc: out, splits } = splitAt(doc, 2);
    expect(splits).toHaveLength(1);
    expect(splits[0].headId).toBe("X");
    expect(splits[0].tailId).not.toBe("X");
    const head = clip(out, "X");
    const tail = clip(out, splits[0].tailId);
    expect(head).toMatchObject({ name: "Shot", startSec: 1, inSec: 2, outSec: 4, speed: 2, groupId: "g", linkId: "l", transitionIn: { kind: "crossfade", durationSec: 0.5 }, keyframes: [keyframes[0]] });
    expect(tail).toMatchObject({ name: "Shot", startSec: 2, inSec: 4, outSec: 6, speed: 2, groupId: "g", linkId: "l", keyframes: [{ id: "k2", atSec: 0.5, props: { opacity: 0.8 } }] });
    expect("transitionIn" in tail).toBe(false);
    expect(rows(out, "v2")).toEqual([
      ["X", 1, 2],
      [tail.id, 2, 3],
    ]);
    assertSorted(out);
  });

  it("skips clips where sec sits at (or within a minimum clip of) an edge, and takes every unlocked track by default", () => {
    const doc = D({ v2: [vid("X", 0, 0, 4)], main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2)], a1: [aud("P", 1, 0, 4)], lock: ["a1"] });
    expect(splitAt(doc, 0).splits).toEqual([]);
    expect(splitAt(doc, 4).splits).toEqual([]);
    expect(splitAt(doc, 2).splits.map((s) => s.headId)).toEqual(["X"]); // A|B already meet at 2; P is on a locked track
    expect(splitAt(doc, 4 - MIN_CLIP_SEC / 2).splits).toEqual([]);
    const all = splitAt(doc, 1);
    expect(all.splits.map((s) => s.headId)).toEqual(["X", "A"]);
    expect(rows(all.doc, "main")).toEqual([
      ["A", 0, 1],
      [all.splits[1].tailId, 1, 2],
      ["B", 2, 4],
    ]);
    const only = splitAt(doc, 1, ["A"]);
    expect(only.splits.map((s) => s.headId)).toEqual(["A"]);
    expect(codeOf(() => splitAt(doc, 2, ["P"]))).toBe("LOCKED");
    expect(codeOf(() => splitAt(doc, 2, ["zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => splitAt(doc, -1))).toBe("BAD_PARAMS");
  });

  it("an image tail keeps inSec 0 and the remaining length", () => {
    const { doc: out, splits } = splitAt(D({ v2: [img("I", 1, 3)] }), 2);
    expect(clip(out, "I")).toMatchObject({ inSec: 0, outSec: 1 });
    expect(clip(out, splits[0].tailId)).toMatchObject({ startSec: 2, inSec: 0, outSec: 2, kind: "image" });
  });
});

/* ------------------------------------------------------------------ removeClips / deleteSide */

describe("removeClips / deleteSide", () => {
  it("re-lays the magnet main track and leaves an overlay's gap unless asked to ripple", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2), vid("Y", 3, 0, 2), vid("Z", 6, 0, 2)], main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2), vid("C", 4, 0, 2)] });
    expect(rows(removeClips(doc, ["B"]), "main")).toEqual([
      ["A", 0, 2],
      ["C", 2, 4],
    ]);
    expect(rows(removeClips(doc, ["X"]), "v2")).toEqual([
      ["Y", 3, 5],
      ["Z", 6, 8],
    ]);
    expect(rows(removeClips(doc, ["X"], { ripple: true }), "v2")).toEqual([
      ["Y", 1, 3],
      ["Z", 4, 6],
    ]);
    expect(rows(removeClips(doc, ["X", "Y"], { ripple: true }), "v2")).toEqual([["Z", 2, 4]]);
    expect(rows(removeClips(doc, ["Y"], { ripple: true }), "v2")).toEqual([
      ["X", 0, 2],
      ["Z", 4, 6],
    ]);
    const multi = removeClips(doc, ["A", "Z"]);
    expect(ids(multi, "main")).toEqual(["B", "C"]);
    expect(ids(multi, "v2")).toEqual(["X", "Y"]);
    expect(codeOf(() => removeClips(doc, ["zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => removeClips(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), ["X"]))).toBe("LOCKED");
    expect(rows(removeClips(D({ settings: { magnet: false }, main: [vid("A", 0, 0, 2), vid("B", 4, 0, 2)] }), ["A"], { ripple: true }), "main")).toEqual([["B", 2, 4]]);
  });

  it("deleteSide drops the part left or right of sec for the clips that contain it", () => {
    const doc = D({ v2: [vid("X", 1, 0, 4)], main: [vid("A", 0, 0, 4), vid("B", 4, 0, 4)] });
    const left = deleteSide(doc, 2, "left");
    const aTail = ids(left, "main")[0]; // the HEAD keeps the id and is the part removed → the survivor is the new-id tail
    expect(aTail).not.toBe("A");
    expect(rows(left, "main")).toEqual([
      [aTail, 0, 2],
      ["B", 2, 6],
    ]);
    expect(clip(left, aTail)).toMatchObject({ name: "A", inSec: 2, outSec: 4 });
    expect(track(left, "v2").clips).toHaveLength(1);
    const xTail = track(left, "v2").clips[0];
    expect(xTail.id).not.toBe("X");
    expect(xTail).toMatchObject({ startSec: 2, inSec: 1, outSec: 4 }); // the tail stays where it was — no ripple on an overlay
    const right = deleteSide(doc, 6, "right");
    expect(rows(right, "main")).toEqual([
      ["A", 0, 4],
      ["B", 4, 6],
    ]);
    expect(clip(right, "B")).toMatchObject({ inSec: 0, outSec: 2 });
    expect(rows(right, "v2")).toEqual([["X", 1, 5]]);
    expect(rows(deleteSide(doc, 9, "left"), "main")).toEqual(rows(doc, "main")); // outside every clip → nothing
    expect(rows(deleteSide(doc, 4, "right"), "main")).toEqual(rows(doc, "main")); // an edge → nothing
    expect(rows(deleteSide(doc, 2, "right", ["X"]), "main")).toEqual(rows(doc, "main"));
    expect(rows(deleteSide(doc, 2, "right", ["X"]), "v2")).toEqual([["X", 1, 2]]);
    expect(codeOf(() => deleteSide(doc, 2, "up" as "left"))).toBe("BAD_PARAMS");
  });
});

/* ------------------------------------------------------------------ duplicate / copy / paste */

describe("duplicateClips / copyClips / pasteClips", () => {
  it("duplicates right after the original — inserted on the magnet main track, the next free slot elsewhere — without group or link", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2, 1, { groupId: "g", linkId: "l" }), vid("Y", 2, 0, 2)], main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2)] });
    const main = duplicateClips(doc, ["A"]);
    expect(rows(main.doc, "main")).toEqual([
      ["A", 0, 2],
      [main.clipIds[0], 2, 4],
      ["B", 4, 6],
    ]);
    expect(clip(main.doc, main.clipIds[0])).toMatchObject({ name: "A", kind: "video", inSec: 0, outSec: 2 });
    const overlay = duplicateClips(doc, ["X"]);
    expect(rows(overlay.doc, "v2")).toEqual([
      ["X", 0, 2],
      ["Y", 2, 4],
      [overlay.clipIds[0], 4, 6],
    ]);
    const copy = clip(overlay.doc, overlay.clipIds[0]);
    expect("groupId" in copy || "linkId" in copy).toBe(false);
    const two = duplicateClips(doc, ["A", "B"]);
    expect(ids(two.doc, "main")).toEqual(["A", two.clipIds[0], "B", two.clipIds[1]]);
    expect(codeOf(() => duplicateClips(doc, ["zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => duplicateClips(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), ["X"]))).toBe("LOCKED");
  });

  it("copies with starts relative to the earliest clip and pastes them at a time, sliding to free slots", () => {
    const doc = D({ v2: [vid("X", 1, 0, 2, 1, { groupId: "g" }), vid("Y", 4, 0, 2)] });
    const clipboard = copyClips(doc, ["Y", "X"]);
    expect(clipboard.map((e) => [e.clip.name, e.trackId, e.trackKind, e.relStartSec])).toEqual([
      ["X", "v2", "video", 0],
      ["Y", "v2", "video", 3],
    ]);
    expect("id" in clipboard[0].clip || "groupId" in clipboard[0].clip).toBe(false);
    const later = pasteClips(doc, clipboard, { sec: 10 });
    expect(rows(later.doc, "v2")).toEqual([
      ["X", 1, 3],
      ["Y", 4, 6],
      [later.clipIds[0], 10, 12],
      [later.clipIds[1], 13, 15],
    ]);
    expect(clip(later.doc, later.clipIds[0]).groupId).toBeUndefined();
    const crowded = pasteClips(doc, clipboard, { sec: 0 });
    expect(rows(crowded.doc, "v2")).toEqual([
      ["X", 1, 3],
      ["Y", 4, 6],
      [crowded.clipIds[0], 6, 8],
      [crowded.clipIds[1], 8, 10],
    ]);
    expect(copyClips(doc, [])).toEqual([]);
    expect(codeOf(() => copyClips(doc, ["zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => pasteClips(doc, clipboard, { sec: -1 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => pasteClips(doc, clipboard, { sec: 0, trackId: "zz" }))).toBe("NOT_FOUND");
    expect(codeOf(() => pasteClips(D({ v2: [], lock: ["v2"] }), clipboard, { sec: 0 }))).toBe("LOCKED");
  });

  it("pastes onto the given track when the original is gone, onto the magnet main track by position, or onto a track it makes", () => {
    const source = D({ v2: [vid("X", 1, 0, 1)], t1: [txt("T", 0, 2)] });
    const clipboard = copyClips(source, ["X"]);
    const target = D({ main: [vid("A", 0, 0, 2), vid("B", 2, 0, 2)] }); // no "v2" here
    const onMain = pasteClips(target, clipboard, { sec: 1.5, trackId: "main" });
    expect(rows(onMain.doc, "main")).toEqual([
      ["A", 0, 2],
      [onMain.clipIds[0], 2, 3],
      ["B", 3, 5],
    ]);
    const made = pasteClips(target, clipboard, { sec: 1.5 });
    expect(made.doc.tracks[0]).toMatchObject({ kind: "video", name: "Video 2" });
    expect(trackOf(made.doc, made.clipIds[0])).toBe(made.doc.tracks[0].id);
    const text = pasteClips(target, copyClips(source, ["T"]), { sec: 2, trackId: "main" }); // main does not fit text → a text track
    expect(text.doc.tracks[0]).toMatchObject({ kind: "text", name: "Text 1" });
    expect(clip(text.doc, text.clipIds[0])).toMatchObject({ kind: "text", startSec: 2 });
    const overlayKept = pasteClips(source, clipboard, { sec: 0, trackId: "main" }); // the original track still exists → it wins
    expect(trackOf(overlayKept.doc, overlayKept.clipIds[0])).toBe("v2");
    expect(pasteClips(target, [], { sec: 0 }).clipIds).toEqual([]);
  });
});

/* ------------------------------------------------------------------ setClipProps */

describe("setClipProps", () => {
  it("a speed change re-lays the magnet main track, must fit on an overlay, and scales keyframes", () => {
    const main = D({ main: [vid("A", 0, 0, 2, 1, { keyframes: [{ id: "k", atSec: 1, props: { opacity: 0.5 } }] }), vid("B", 2, 0, 2)] });
    const faster = setClipProps(main, "A", { speed: 2 });
    expect(rows(faster, "main")).toEqual([
      ["A", 0, 1],
      ["B", 1, 3],
    ]);
    expect(clip(faster, "A").keyframes[0].atSec).toBe(0.5);
    const overlay = D({ v2: [vid("X", 0, 0, 2), vid("Y", 2, 0, 2)] });
    expect(codeOf(() => setClipProps(overlay, "X", { speed: 0.5 }))).toBe("OVERLAP");
    expect(round(clipEnd(clip(setClipProps(overlay, "X", { speed: 4 }), "X")))).toBe(0.5);
    expect(codeOf(() => setClipProps(D({ v2: [img("I", 0, 3)] }), "I", { speed: 2 }))).toBe("BAD_PARAMS");
  });

  it("validates the ranges and the kinds, merges transform and text, clears crop and transition with null", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2, 1, { crop: { left: 0.1, top: 0, right: 0, bottom: 0 }, transitionIn: { kind: "fade-black", durationSec: 1 } })], t1: [txt("T", 0, 2)] });
    expect(codeOf(() => setClipProps(doc, "X", { speed: 0 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { volume: 3 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { opacity: -0.1 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { name: "   " }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { text: { content: "x" } }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { transform: { scale: 0 } }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "X", { transitionIn: { kind: "crossfade", durationSec: 9 } }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "zz", { muted: true }))).toBe("NOT_FOUND");
    expect(codeOf(() => setClipProps(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), "X", { muted: true }))).toBe("LOCKED");
    const out = setClipProps(doc, "X", { name: " Hero ", volume: 0.5, muted: true, opacity: 0.7, enabled: false, transform: { x: 0.25, flipH: true }, crop: null, transitionIn: null });
    expect(clip(out, "X")).toMatchObject({ name: "Hero", volume: 0.5, muted: true, opacity: 0.7, enabled: false, transform: { ...IDENTITY_TRANSFORM, x: 0.25, flipH: true } });
    expect("crop" in clip(out, "X") || "transitionIn" in clip(out, "X")).toBe(false);
    const set = setClipProps(doc, "X", { crop: { left: 0, top: 0.2, right: 0, bottom: 0 }, transitionIn: { kind: "crossfade", durationSec: 0.5 } });
    expect(clip(set, "X")).toMatchObject({ crop: { top: 0.2 }, transitionIn: { kind: "crossfade", durationSec: 0.5 } });
    const text = setClipProps(doc, "T", { text: { content: "Hello", bold: false } });
    expect(clip(text, "T").text).toEqual({ ...DEFAULT_TEXT, content: "Hello", bold: false });
    expect(clip(setClipProps(doc, "X", {}), "X")).toEqual(clip(doc, "X"));
  });
});

/* ------------------------------------------------------------------ markers */

describe("markers", () => {
  it("adds with cycling colours, keeps them sorted, sets and removes", () => {
    let doc = D();
    const made: string[] = [];
    for (let i = 0; i < 7; i++) {
      const r = addMarker(doc, 7 - i, i === 3 ? { label: " three " } : {});
      doc = r.doc;
      made.push(r.markerId);
    }
    expect(doc.markers.map((m) => m.sec)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(doc.markers.map((m) => m.color)).toEqual([MARKER_COLORS[0], MARKER_COLORS[5], MARKER_COLORS[4], MARKER_COLORS[3], MARKER_COLORS[2], MARKER_COLORS[1], MARKER_COLORS[0]]);
    expect(doc.markers.find((m) => m.id === made[3])).toMatchObject({ sec: 4, label: "three" });
    expect("label" in doc.markers[0]).toBe(false);
    const custom = addMarker(doc, 0.5, { color: "#123456", label: "cue" });
    expect(custom.doc.markers[0]).toMatchObject({ id: custom.markerId, sec: 0.5, color: "#123456", label: "cue" });
    const moved = setMarker(doc, made[0], { sec: 0, label: "start", color: "#abcdef" });
    expect(moved.markers[0]).toMatchObject({ id: made[0], sec: 0, label: "start", color: "#abcdef" });
    expect("label" in setMarker(moved, made[0], { label: "" }).markers[0]).toBe(false);
    expect(removeMarker(doc, made[0]).markers).toHaveLength(6);
    expect(codeOf(() => setMarker(doc, "zz", { sec: 1 }))).toBe("NOT_FOUND");
    expect(codeOf(() => removeMarker(doc, "zz"))).toBe("NOT_FOUND");
    expect(codeOf(() => addMarker(doc, -1))).toBe("BAD_PARAMS");
    expect(codeOf(() => setMarker(doc, made[0], { sec: -1 }))).toBe("BAD_PARAMS");
  });
});

/* ------------------------------------------------------------------ groups + links */

describe("groups and links", () => {
  it("groupClips needs two clips, tags them, and ungroupClips strips the tag", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2)], a1: [aud("P", 0, 0, 2)], main: [vid("A", 0, 0, 2)] });
    const { doc: grouped, groupId } = groupClips(doc, ["X", "P"]);
    expect(groupId.startsWith("grp_")).toBe(true);
    expect([clip(grouped, "X").groupId, clip(grouped, "P").groupId, clip(grouped, "A").groupId]).toEqual([groupId, groupId, undefined]);
    const ungrouped = ungroupClips(grouped, ["X"]);
    expect("groupId" in clip(ungrouped, "X")).toBe(false);
    expect(clip(ungrouped, "P").groupId).toBe(groupId);
    expect(codeOf(() => groupClips(doc, ["X"]))).toBe("BAD_PARAMS");
    expect(codeOf(() => groupClips(doc, ["X", "X"]))).toBe("BAD_PARAMS");
    expect(codeOf(() => groupClips(doc, ["X", "zz"]))).toBe("NOT_FOUND");
    expect(codeOf(() => groupClips(D({ v2: [vid("X", 0, 0, 2)], a1: [aud("P", 0, 0, 2)], lock: ["a1"] }), ["X", "P"]))).toBe("LOCKED");
    expect(codeOf(() => ungroupClips(doc, []))).toBe("BAD_PARAMS");
  });

  it("linkClips / unlinkClips do the same with linkId", () => {
    const doc = D({ v2: [vid("X", 0, 0, 2)], a1: [aud("P", 0, 0, 2)] });
    const { doc: linked, linkId } = linkClips(doc, ["X", "P"]);
    expect(linkId.startsWith("lnk_")).toBe(true);
    expect([clip(linked, "X").linkId, clip(linked, "P").linkId]).toEqual([linkId, linkId]);
    const unlinked = unlinkClips(linked, ["X", "P"]);
    expect("linkId" in clip(unlinked, "X") || "linkId" in clip(unlinked, "P")).toBe(false);
    expect(codeOf(() => linkClips(doc, ["X"]))).toBe("BAD_PARAMS");
    expect(codeOf(() => unlinkClips(doc, ["zz"]))).toBe("NOT_FOUND");
  });
});

/* ------------------------------------------------------------------ detachAudio */

describe("detachAudio", () => {
  it("makes a linked audio clip with the same media / range / speed / volume / start on the first audio track and mutes the video", () => {
    const keyframes = [
      { id: "k1", atSec: 0.5, props: { volume: 0.2, opacity: 0.5 } },
      { id: "k2", atSec: 1, props: { scale: 2 } },
    ];
    const doc = D({ main: [vid("A", 0, 1, 5, 2, { name: "Shot", volume: 0.5, keyframes, nodeId: "n1" })] });
    const { doc: out, audioClipId } = detachAudio(doc, "A");
    const video = clip(out, "A");
    const audio = clip(out, audioClipId);
    expect(trackOf(out, audioClipId)).toBe("a1");
    expect(video.muted).toBe(true);
    expect(video.linkId).toBeDefined();
    expect(audio).toMatchObject({ kind: "audio", name: "Shot · audio", handle: H, nodeId: "n1", sourceDurationSec: 10, startSec: 0, inSec: 1, outSec: 5, speed: 2, volume: 0.5, muted: false, linkId: video.linkId, enabled: true });
    expect(audio.keyframes).toHaveLength(1);
    expect(audio.keyframes[0]).toMatchObject({ atSec: 0.5, props: { volume: 0.2 } });
    expect(video.keyframes).toEqual(keyframes);
    expect(codeOf(() => detachAudio(out, "A"))).toBe("BAD_PARAMS"); // already detached
    const moved = moveClip(out, "A", { startSec: 3 });
    expect(clip(moved, audioClipId).startSec).toBe(0); // the main track is gapless: A stays at 0 → the audio too
    const overlay = detachAudio(D({ v2: [vid("X", 4, 0, 2)], a1: [aud("P", 4, 0, 1)] }), "X");
    expect(clip(overlay.doc, overlay.audioClipId).startSec).toBe(5); // P occupies 4…5 → the next free slot
    const linkedMove = moveClip(overlay.doc, "X", { startSec: 8 });
    expect(clip(linkedMove, overlay.audioClipId).startSec).toBe(9);
  });

  it("refuses non-video clips and locked tracks, and makes an audio track when there is none", () => {
    expect(codeOf(() => detachAudio(D({ v2: [img("I", 0, 3)] }), "I"))).toBe("BAD_PARAMS");
    expect(codeOf(() => detachAudio(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), "X"))).toBe("LOCKED");
    expect(codeOf(() => detachAudio(D({ v2: [vid("X", 0, 0, 2)], lock: ["a1"] }), "X"))).toBe("LOCKED");
    expect(codeOf(() => detachAudio(D(), "zz"))).toBe("NOT_FOUND");
    const noAudio = D({ tracks: [trk("main", "video", [vid("A", 0, 0, 2)], { main: true })] });
    const out = detachAudio(noAudio, "A");
    expect(out.doc.tracks.map((t) => t.name)).toEqual(["main", "Audio 1"]);
    expect(trackOf(out.doc, out.audioClipId)).toBe(out.doc.tracks[1].id);
  });
});

/* ------------------------------------------------------------------ keyframes */

describe("keyframes", () => {
  it("adds, merges within half a frame, sets and removes", () => {
    const doc = D({ v2: [vid("X", 0, 0, 4)] });
    const a = addKeyframe(doc, "X", 1, { opacity: 0.5 });
    expect(clip(a.doc, "X").keyframes).toEqual([{ id: a.keyframeId, atSec: 1, props: { opacity: 0.5 } }]);
    const merged = addKeyframe(a.doc, "X", 1.01, { scale: 2 }); // within 1 / 60 s at 30 fps
    expect(merged.keyframeId).toBe(a.keyframeId);
    expect(clip(merged.doc, "X").keyframes).toEqual([{ id: a.keyframeId, atSec: 1, props: { opacity: 0.5, scale: 2 } }]);
    const separate = addKeyframe(merged.doc, "X", 0.5, { opacity: 0 });
    expect(separate.keyframeId).not.toBe(a.keyframeId);
    expect(clip(separate.doc, "X").keyframes.map((k) => k.atSec)).toEqual([0.5, 1]);
    const far = addKeyframe(merged.doc, "X", 1.02, { opacity: 1 });
    expect(far.keyframeId).not.toBe(a.keyframeId);
    const set = setKeyframe(separate.doc, "X", a.keyframeId, { atSec: 0.25, props: { rotation: 90 } });
    expect(clip(set, "X").keyframes).toEqual([
      { id: a.keyframeId, atSec: 0.25, props: { rotation: 90 } },
      { id: separate.keyframeId, atSec: 0.5, props: { opacity: 0 } },
    ]);
    expect(clip(removeKeyframe(set, "X", a.keyframeId), "X").keyframes.map((k) => k.id)).toEqual([separate.keyframeId]);
    expect(addKeyframe(doc, "X", 4, { opacity: 1 }).doc.tracks[0].clips[0].keyframes[0].atSec).toBe(4); // the clip's end is allowed
    expect(codeOf(() => addKeyframe(doc, "X", 4.5, { opacity: 1 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addKeyframe(doc, "X", -1, { opacity: 1 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addKeyframe(doc, "X", 1, { opacity: 2 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => addKeyframe(doc, "X", 1, { bogus: 1 } as never))).toBe("BAD_PARAMS");
    expect(codeOf(() => setKeyframe(a.doc, "X", "zz", { atSec: 1 }))).toBe("NOT_FOUND");
    expect(codeOf(() => setKeyframe(a.doc, "X", a.keyframeId, { atSec: 9 }))).toBe("BAD_PARAMS");
    expect(codeOf(() => removeKeyframe(a.doc, "X", "zz"))).toBe("NOT_FOUND");
    expect(codeOf(() => addKeyframe(doc, "zz", 1, {}))).toBe("NOT_FOUND");
    expect(codeOf(() => addKeyframe(D({ v2: [vid("X", 0, 0, 4)], lock: ["v2"] }), "X", 1, {}))).toBe("LOCKED");
    const fps60 = D({ fps: 60, v2: [vid("X", 0, 0, 4, 1, { keyframes: [{ id: "k", atSec: 1, props: {} }] })] });
    expect(addKeyframe(fps60, "X", 1.01, {}).keyframeId).not.toBe("k"); // half a frame at 60 fps is 1 / 120 s
  });
});

/* ------------------------------------------------------------------ freezeFrame */

describe("freezeFrame", () => {
  it("on the magnet main track: head, the freeze image, tail, then everything re-laid", () => {
    const doc = D({ main: [vid("A", 0, 0, 4, 1, { name: "Shot", opacity: 0.5, transform: { ...IDENTITY_TRANSFORM, scale: 1.5 } }), vid("B", 4, 0, 4)] });
    const { doc: out, imageClipId } = freezeFrame(doc, "A", 2, { handle: FRAME, posterKey: "pk" });
    const image = clip(out, imageClipId);
    expect(image).toMatchObject({ kind: "image", name: "Shot · freeze", handle: FRAME, posterKey: "pk", inSec: 0, outSec: IMAGE_DEFAULT_SEC, speed: 1, opacity: 0.5, transform: { scale: 1.5 }, keyframes: [] });
    const tailId = ids(out, "main")[2];
    expect(rows(out, "main")).toEqual([
      ["A", 0, 2],
      [imageClipId, 2, 5],
      [tailId, 5, 7],
      ["B", 7, 11],
    ]);
    expect(clip(out, tailId)).toMatchObject({ inSec: 2, outSec: 4, kind: "video" });
    const custom = freezeFrame(doc, "A", 2, { handle: FRAME, durationSec: 1 });
    expect(rows(custom.doc, "main")[1]).toEqual([custom.imageClipId, 2, 3]);
  });

  it("on an overlay the tail and every later clip shift right by the freeze; the clip's edges put the image before or after it", () => {
    const doc = D({ v2: [vid("X", 1, 0, 4), vid("Y", 6, 0, 2)] });
    const { doc: out, imageClipId } = freezeFrame(doc, "X", 3, { handle: FRAME });
    const tailId = ids(out, "v2")[2];
    expect(rows(out, "v2")).toEqual([
      ["X", 1, 3],
      [imageClipId, 3, 6],
      [tailId, 6, 8],
      ["Y", 9, 11],
    ]);
    const atStart = freezeFrame(doc, "X", 1, { handle: FRAME });
    expect(rows(atStart.doc, "v2")).toEqual([
      [atStart.imageClipId, 1, 4],
      ["X", 4, 8],
      ["Y", 9, 11],
    ]);
    const atEnd = freezeFrame(doc, "X", 5, { handle: FRAME });
    expect(rows(atEnd.doc, "v2")).toEqual([
      ["X", 1, 5],
      [atEnd.imageClipId, 5, 8],
      ["Y", 9, 11],
    ]);
    expect(codeOf(() => freezeFrame(doc, "X", 7, { handle: FRAME }))).toBe("BAD_PARAMS"); // outside X
    expect(codeOf(() => freezeFrame(D({ v2: [img("I", 0, 3)] }), "I", 1, { handle: FRAME }))).toBe("BAD_PARAMS");
    expect(codeOf(() => freezeFrame(D({ v2: [vid("X", 0, 0, 4)], lock: ["v2"] }), "X", 1, { handle: FRAME }))).toBe("LOCKED");
    expect(codeOf(() => freezeFrame(doc, "zz", 1, { handle: FRAME }))).toBe("NOT_FOUND");
    expect(codeOf(() => freezeFrame(doc, "X", 2, { handle: FRAME, durationSec: 0 }))).toBe("BAD_PARAMS");
  });
});

/* ------------------------------------------------------------------ geometry helpers */

describe("freeSlotAfter / overlapsTrack", () => {
  it("find the first fitting start and detect collisions with exceptions", () => {
    const t = trk("v", "video", [vid("X", 1, 0, 2), vid("Y", 4, 0, 1)]);
    expect(freeSlotAfter(t, 0, 1)).toBe(0);
    expect(freeSlotAfter(t, 0, 1.5)).toBe(5); // 0…1.5 hits X (1…3); 3…4.5 hits Y (4…5) → after Y
    expect(freeSlotAfter(t, 0, 0.5)).toBe(0);
    expect(freeSlotAfter(t, 3, 1)).toBe(3); // 3…4 sits exactly between X and Y
    expect(freeSlotAfter(t, 2, 1)).toBe(3);
    expect(freeSlotAfter(t, 3.5, 1)).toBe(5);
    expect(freeSlotAfter(t, 9, 4)).toBe(9);
    expect(freeSlotAfter(t, 1, 2, ["X"])).toBe(1);
    expect(freeSlotAfter(t, -5, 1)).toBe(0);
    expect(overlapsTrack(t, 0, 1)).toBe(false);
    expect(overlapsTrack(t, 0, 1.001)).toBe(true);
    expect(overlapsTrack(t, 3, 4)).toBe(false);
    expect(overlapsTrack(t, 2, 3, ["X"])).toBe(false);
    expect(overlapsTrack(t, 4.5, 4.6)).toBe(true);
  });

  it("freeSlotAfter slides past a run of clips", () => {
    const t = trk("v", "video", [vid("X", 0, 0, 2), vid("Y", 2, 0, 2), vid("Z", 4, 0, 2)]);
    expect(freeSlotAfter(t, 1, 1)).toBe(6);
    expect(freeSlotAfter(t, 6, 1)).toBe(6);
  });
});

/* ------------------------------------------------------------------ the purity contract */

describe("purity", () => {
  it("no op mutates its input, every op returns a new doc, and updatedAt is left to the store", () => {
    const doc = D({
      v2: [vid("X", 0, 0, 2, 1, { keyframes: [{ id: "k", atSec: 1, props: { opacity: 0.5 } }] }), vid("Y", 5, 0, 2)],
      t1: [txt("T", 0, 2)],
      main: [vid("A", 0, 0, 4), vid("B", 4, 0, 2)],
      a1: [aud("P", 0, 0, 2)],
      markers: [{ id: "m", sec: 1, color: "#fff" }],
    });
    const before = JSON.stringify(doc);
    const results: TimelineDoc[] = [
      addClip(doc, "main", { kind: "video", name: "C", handle: H, outSec: 1 }, 1).doc,
      moveClip(doc, "A", { startSec: 9 }),
      trimClip(doc, "X", { inSec: 0.5 }),
      splitAt(doc, 2).doc,
      removeClips(doc, ["X"], { ripple: true }),
      deleteSide(doc, 2, "left"),
      duplicateClips(doc, ["A", "X"]).doc,
      pasteClips(doc, copyClips(doc, ["X", "P"]), { sec: 20 }).doc,
      setClipProps(doc, "A", { speed: 2, transform: { scale: 2 } }),
      addTrack(doc, "audio").doc,
      removeTrack(doc, "v2"),
      setTrackProps(doc, "v2", { locked: true }),
      moveTrack(doc, "t1", 1),
      addMarker(doc, 3).doc,
      setMarker(doc, "m", { sec: 2 }),
      removeMarker(doc, "m"),
      groupClips(doc, ["X", "P"]).doc,
      ungroupClips(doc, ["X"]),
      linkClips(doc, ["A", "P"]).doc,
      unlinkClips(doc, ["A"]),
      detachAudio(doc, "A").doc,
      addKeyframe(doc, "X", 1.5, { scale: 2 }).doc,
      setKeyframe(doc, "X", "k", { atSec: 0.2 }),
      removeKeyframe(doc, "X", "k"),
      freezeFrame(doc, "A", 2, { handle: FRAME }).doc,
      setSettings(doc, { magnet: true }),
      setInOut(doc, { inSec: 1, outSec: 2 }),
      setDocProps(doc, { name: "Renamed" }),
      layoutMain(doc),
      ensureTrack(doc, "video").doc,
    ];
    expect(JSON.stringify(doc)).toBe(before);
    for (const r of results) {
      expect(r).not.toBe(doc);
      expect(r.updatedAt).toBe(1);
      expect(r.createdAt).toBe(1);
      assertSorted(r);
    }
    // a result is itself a valid input: chaining ops on frozen intermediate docs works too
    const chained = deepFreeze(moveClip(deepFreeze(splitAt(deepFreeze(results[0]), 3).doc), "B", { startSec: 0 }));
    expect(ids(chained, "main")[0]).toBe("B");
    expect(clipDuration(clip(chained, "B"))).toBe(2);
  });

  it("errors carry the code, a message and an optional detail", () => {
    try {
      moveClip(D({ v2: [vid("X", 0, 0, 2)], lock: ["v2"] }), "X", { startSec: 1 });
      throw new Error("expected LOCKED");
    } catch (e) {
      expect(e).toBeInstanceOf(TimelineOpError);
      const err = e as TimelineOpError;
      expect(err.code).toBe("LOCKED");
      expect(err.name).toBe("TimelineOpError");
      expect(err.message).toContain("locked");
      expect(err.detail).toBe("v2");
    }
  });
});
