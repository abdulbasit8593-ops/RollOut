/**
 * Sound as media (2026-09-17): an audio card joins the pool as kind audio,
 * mediaTypeOf answers "audio" for an audio asset (its port resolves from
 * data.kind), the "media" section rule still excludes sound (no grade on
 * audio), the Library knows sound files, a card's own sequence puts an audio
 * card on the audio track with its volume, and a linked compound refreshes
 * from its sequence (never from itself, never in a ping-pong).
 */
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { isMediaReady, isMediaSettled, isReadyAudio, isReadyImage, isReadyVideo, readyVideoPool } from "../src/kernel/media/pool";
import { mediaTypeOf, sectionApplies } from "../src/kernel/registry/inspectorSections";
import { AUDIO_EXTS, isMediaFile, mediaKindOf } from "../src/plugins/library/libraryCore";
import { buildCanvasSequence, clipInputOfCard, compoundInputOf, linksTo, refreshLinkedCompounds } from "../src/plugins/studio/canvasSequences";
import { addClip, createDoc, trimClip } from "../src/plugins/studio/timeline/ops";
import { mainTrack } from "../src/plugins/studio/timeline/model";

const audioCard = { id: "a1", type: "py.audio", data: { name: "Clip · audio", kind: "audio", status: "ready", blobKey: "genvid:v1", sourceNodeId: "v1", durationSec: 8, volume: 0.5, muted: true } };
const video = { id: "v1", type: "genVideo", data: { status: "ready", blobKey: "genvid:v1", durationSec: 8, posterKey: "p:v1" } };

describe("media readiness is a fact, not a word (the status standard R5, rebuild step S4b)", () => {
  const card = (type: string, data: Record<string, unknown>) => ({ id: "n", type, data });
  it("isMediaReady = a handle + no needsProbe + not unreadable; the legacy branch lets an old in-flight word veto until S8", () => {
    // the facts (no status word at all — how S5-S7 writers leave a card)
    expect(isMediaReady(card("asset", { kind: "video", path: "C:/a.mp4" }))).toBe(true);
    expect(isMediaReady(card("genImage", { blobKey: "genimg:x" }))).toBe(true);
    expect(isMediaReady(card("asset", { kind: "video", path: "blob:s", ephemeral: true }))).toBe(true);
    expect(isMediaReady(card("asset", { kind: "video", path: "C:/a.mp4", needsProbe: true }))).toBe(false);
    expect(isMediaReady(card("asset", { kind: "video", path: "C:/a.mp4", unreadable: true }))).toBe(false);
    expect(isMediaReady(card("asset", { kind: "video" }))).toBe(false); // names no bytes
    expect(isMediaReady(card("asset", { kind: "video", path: "" }))).toBe(false);
    // the legacy words (until S8): only the ready word lets the facts decide
    expect(isMediaReady(card("asset", { kind: "video", path: "C:/a.mp4", status: "ready" }))).toBe(true);
    for (const w of ["processing", "error", "queued", "generating", "failed", "cancelled", "idle", "some-plugin-word"]) {
      expect(isMediaReady(card("genVideo", { blobKey: "genvid:x", status: w })), w).toBe(false);
    }
    expect(isMediaReady(card("genVideo", { status: "ready" }))).toBe(false); // the word alone never made media usable
    expect(isMediaReady(card("asset", { kind: "video", path: "C:/a.mp4", status: "ready", unreadable: true }))).toBe(false);
    // settled = the facts without the handle (a mirrored sound card may draw its source's bytes)
    expect(isMediaSettled({ kind: "audio" })).toBe(true);
    expect(isMediaSettled({ needsProbe: true })).toBe(false);
    expect(isMediaSettled(undefined)).toBe(true);
  });
  it("isReadyVideo / isReadyAudio / isReadyImage are isMediaReady plus their kind; the Audio card without its video's bytes is not ready", () => {
    expect(isReadyVideo(card("genVideo", { blobKey: "genvid:x" }))).toBe(true);
    expect(isReadyVideo(card("asset", { kind: "video", path: "C:/a.mp4", needsProbe: true }))).toBe(false);
    expect(isReadyImage(card("asset", { kind: "image", path: "C:/a.png" }))).toBe(true);
    expect(isReadyImage(card("asset", { kind: "image", path: "C:/a.png", unreadable: true }))).toBe(false);
    expect(isReadyAudio(card("py.audio", { kind: "audio", blobKey: "genvid:v1" }))).toBe(true); // no word needed
    expect(isReadyAudio(card("py.audio", { kind: "audio", status: "ready" }))).toBe(false); // mirrors nothing yet
    expect(isReadyAudio(card("asset", { kind: "audio", path: "C:/s.wav", needsProbe: true }))).toBe(false);
  });
});

describe("the pool", () => {
  it("a ready audio card is audio (never a video) and rides the pool with kind audio", () => {
    expect(isReadyAudio(audioCard)).toBe(true);
    expect(isReadyVideo(audioCard)).toBe(false);
    expect(isReadyAudio({ id: "x", type: "py.audio", data: { kind: "audio", status: "ready" } })).toBe(false); // no bytes yet
    const pool = readyVideoPool([video, audioCard]);
    expect(pool.map((e) => [e.nodeId, e.meta.kind])).toEqual([
      ["v1", "video"],
      ["a1", "audio"],
    ]);
  });
  it("an audio ASSET answers mediaTypeOf audio; the media rule (the grade) excludes it, the audio rule includes it", () => {
    const asset = { id: "s1", type: "asset", data: { kind: "audio", status: "ready", path: "C:/x.mp3" } };
    expect(mediaTypeOf(asset)).toBe("audio");
    const grade = { id: "g", tab: "adjust" as const, order: 1, appliesTo: { dataTypes: ["media" as const] }, title: "", component: null, pluginId: "core" };
    expect(sectionApplies(grade, asset)).toBe(false);
    expect(sectionApplies({ ...grade, appliesTo: { dataTypes: ["audio"] } }, asset)).toBe(true);
    expect(sectionApplies(grade, { id: "s2", type: "asset", data: { kind: "video" } })).toBe(true);
  });
});

describe("the Library knows sound files", () => {
  it("extensions and kinds", () => {
    expect(AUDIO_EXTS).toContain("mp3");
    expect(isMediaFile("song.MP3")).toBe(true);
    expect(isMediaFile("notes.txt")).toBe(false);
    expect(mediaKindOf("a/b/song.wav")).toBe("audio");
    expect(mediaKindOf("a/b/clip.mp4")).toBe("video");
    expect(mediaKindOf("a/b/pic.png")).toBe("image");
  });
});

describe("an audio card's own sequence", () => {
  it("puts the card on the audio track with its volume and mute", () => {
    const input = clipInputOfCard(audioCard);
    expect(input).toMatchObject({ kind: "audio", volume: 0.5, muted: true, nodeId: "a1" });
    const doc = buildCanvasSequence({ projectId: "p", canvasId: "c", name: "a", card: audioCard, now: 1 });
    expect(mainTrack(doc)!.clips).toHaveLength(0);
    const audioTrack = doc.tracks.find((t) => t.kind === "audio")!;
    expect(audioTrack.clips).toHaveLength(1);
    expect(audioTrack.clips[0]).toMatchObject({ kind: "audio", volume: 0.5, muted: true });
  });
});

describe("linked compounds", () => {
  const H = { src: "blob" as const, key: "genvid:v1" };
  it("a compound made from a sequence is linked; it refreshes when the sequence moves on, keeps a trim, never refreshes from itself or in a cycle", () => {
    let src = createDoc({ id: "src", projectId: "p", name: "Src", now: 10, origin: { canvasId: "c" } });
    src = addClip(src, mainTrack(src)!.id, { kind: "video", handle: H, name: "A", outSec: 4, sourceDurationSec: 4 }).doc;
    src = { ...src, updatedAt: 10 };
    let host = createDoc({ id: "host", projectId: "p", name: "Host", now: 10 });
    const input = compoundInputOf(src);
    expect(input).toMatchObject({ kind: "compound", linkedSequenceId: "src", linkedAt: 10, outSec: 4 });
    host = addClip(host, mainTrack(host)!.id, input).doc;
    expect(linksTo(host, "src")).toBe(true);
    expect(linksTo(src, "host")).toBe(false);
    // nothing moved: nothing to refresh
    expect(refreshLinkedCompounds([src, host], 20)).toEqual([]);
    // the source grows: the compound spans it again
    src = addClip(src, mainTrack(src)!.id, { kind: "video", handle: H, name: "B", outSec: 2, sourceDurationSec: 2 }).doc;
    src = { ...src, updatedAt: 30 };
    const [h2] = refreshLinkedCompounds([src, host], 40);
    expect(h2.id).toBe("host");
    expect(h2.updatedAt).toBe(40);
    const c2 = mainTrack(h2)!.clips[0];
    expect(c2).toMatchObject({ outSec: 6, sourceDurationSec: 6, linkedAt: 30 });
    expect(c2.compound!.tracks.flatMap((t) => t.clips).map((c) => c.name)).toEqual(["A", "B"]);
    // a trimmed compound keeps its window when the source changes again
    const trimmed = trimClip(h2, c2.id, { outSec: 3 });
    let src3 = { ...src, name: "Src renamed", updatedAt: 50 };
    const [h3] = refreshLinkedCompounds([src3, trimmed], 60);
    expect(mainTrack(h3)!.clips[0].outSec).toBe(3);
    // a cycle (the source holds a compound linked to the host) refreshes nothing, whichever side moved
    src3 = addClip(src3, mainTrack(src3)!.id, compoundInputOf(h3)).doc;
    src3 = { ...src3, updatedAt: 70 };
    expect(refreshLinkedCompounds([src3, h3], 80)).toEqual([]);
    expect(refreshLinkedCompounds([src3, { ...h3, updatedAt: 90 }], 100)).toEqual([]);
    // a document never refreshes from itself
    let selfy = createDoc({ id: "me", projectId: "p", name: "Me", now: 1 });
    selfy = addClip(selfy, mainTrack(selfy)!.id, { ...compoundInputOf(src), linkedSequenceId: "me", linkedAt: 0 }).doc;
    expect(refreshLinkedCompounds([{ ...selfy, updatedAt: 5 }], 6)).toEqual([]);
  });
});
