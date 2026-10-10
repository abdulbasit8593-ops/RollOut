/**
 * The Studio export (2026-09-16): the pure half — what an export covers
 * (the whole timeline inside In / Out, or the selection alone), the recorder
 * MIME the WebView can write, the WAV encoder, the audio segment maths — and
 * the command's shape (UI only, off the desktop refused).
 */
import { describe, expect, it } from "vitest";
import type { MediaHandle } from "../src/kernel/protocol/media";
import { DEFAULT_SETTINGS, IDENTITY_TRANSFORM, type Clip, type TimelineDoc, type Track } from "../src/plugins/studio/timeline/model";
import { audioSegment, encodeWav, exportFileName, exportPathFor, pickRecorderMime, planExport } from "../src/plugins/studio/timeline/exportPure";
import { manifest } from "../src/plugins/studio/manifest";

const H: MediaHandle = { src: "blob", key: "genvid:n1" };
const mk = (id: string, start: number, inSec: number, outSec: number, speed = 1): Clip => ({ id, kind: "video", name: id, startSec: start, inSec, outSec, speed, volume: 1, muted: false, opacity: 1, transform: { ...IDENTITY_TRANSFORM }, enabled: true, keyframes: [], handle: H, sourceDurationSec: 10 });
const trk = (id: string, kind: Track["kind"], clips: Clip[], extra: Partial<Track> = {}): Track => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips, ...extra });
const doc = (extra: Partial<TimelineDoc> = {}): TimelineDoc => ({ schemaVersion: 2, id: "t", projectId: "p", name: "My cut!", fps: 30, width: 1080, height: 1920, tracks: [trk("main", "video", [mk("A", 0, 0, 2), mk("B", 2, 0, 4)], { main: true }), trk("a1", "audio", [mk("P", 1, 0, 5)])], markers: [], settings: { ...DEFAULT_SETTINGS }, createdAt: 0, updatedAt: 0, ...extra });

describe("planExport", () => {
  it("the timeline: 0 → its end, or its In / Out when set; the selection: those clips alone from their first start to their last end", () => {
    expect(planExport(doc(), "timeline", "video+audio", [])).toMatchObject({ fromSec: 0, toSec: 6, include: "video+audio" });
    expect(planExport(doc({ inSec: 1, outSec: 3 }), "timeline", "audio", [])).toMatchObject({ fromSec: 1, toSec: 3 });
    const sel = planExport(doc({ inSec: 1, outSec: 3 }), "selection", "video", ["B", "P"]);
    expect(sel).toMatchObject({ fromSec: 1, toSec: 6 });
    expect(sel.doc.tracks.map((t) => t.clips.map((c) => c.id))).toEqual([["B"], ["P"]]);
    expect(sel.doc.inSec).toBeUndefined();
    expect(() => planExport(doc(), "selection", "video", [])).toThrow(/nothing selected/);
    expect(() => planExport(doc({ tracks: [] }), "timeline", "video", [])).toThrow(/empty/);
  });
});

describe("the recorder MIME, the file name, the WAV, the audio segments", () => {
  it("prefers MP4 when the WebView can write it, else WebM; audio-only asks for opus", () => {
    const only = (ok: string[]) => (m: string) => ok.includes(m);
    expect(pickRecorderMime(only(["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/webm;codecs=vp9,opus"]), "video+audio")).toEqual({ mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" });
    expect(pickRecorderMime(only(["video/webm;codecs=vp9,opus", "video/webm"]), "video+audio")).toEqual({ mime: "video/webm;codecs=vp9,opus", ext: "webm" });
    expect(pickRecorderMime(only(["video/webm"]), "video")).toEqual({ mime: "video/webm", ext: "webm" });
    expect(pickRecorderMime(only(["audio/webm;codecs=opus"]), "audio")?.ext).toBe("webm");
    expect(pickRecorderMime(() => false, "video+audio")).toBeNull();
    expect(exportFileName("My cut!", "timeline", "video+audio", "mp4")).toBe("My_cut.mp4");
    expect(exportFileName("My cut!", "selection", "audio", "wav")).toBe("My_cut-selection-audio.wav");
    expect(exportFileName("", "timeline", "video", "webm")).toBe("timeline-video.webm");
    // an agent's path takes the format's extension (2026-10-11)
    expect(exportPathFor("C:/out/cut.mp4", "mp4")).toBe("C:/out/cut.mp4");
    expect(exportPathFor("C:/out/cut.MP4", "mp4")).toBe("C:/out/cut.MP4");
    expect(exportPathFor("C:/out/cut.mov", "webm")).toBe("C:/out/cut.webm");
    expect(exportPathFor("C:/out/cut", "wav")).toBe("C:/out/cut.wav");
    expect(exportPathFor("C:/out.dir/cut", "mp4")).toBe("C:/out.dir/cut.mp4");
  });
  it("encodeWav writes a 44-byte RIFF header and 16-bit interleaved samples", () => {
    const wav = encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5, 0.5, 0.5])], 48000);
    expect(wav.byteLength).toBe(44 + 3 * 2 * 2);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    const v = new DataView(wav.buffer);
    expect(v.getUint16(22, true)).toBe(2); // channels
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getInt16(44, true)).toBe(0);
    expect(v.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff)); // DataView truncates
    expect(v.getInt16(48, true)).toBe(0x7fff);
    expect(v.getInt16(52, true)).toBe(-0x8000);
  });
  it("audioSegment: where a clip's sound sits in the mix — clipped to the range, offset into the source, speed applied", () => {
    expect(audioSegment(mk("A", 2, 1, 5), 0, 10)).toEqual({ at: 2, offset: 1, duration: 4 });
    expect(audioSegment(mk("A", 2, 1, 5), 3, 4)).toEqual({ at: 0, offset: 2, duration: 1 });
    expect(audioSegment(mk("A", 2, 0, 4, 2), 0, 10)).toEqual({ at: 2, offset: 0, duration: 4 }); // 2 s on the timeline = 4 s of source at 2×
    expect(audioSegment(mk("A", 2, 1, 5), 7, 10)).toBeNull();
  });
});

describe("the command", () => {
  it("studio.export and the compound commands are declared by the manifest", () => {
    for (const n of ["studio.export", "studio.makeCompound", "studio.explodeCompound", "studio.setMediaView"]) expect(manifest.contributes.commands).toContain(n);
  });
});

describe("the sequence tabs (2026-09-17)", () => {
  it("nextSequenceName hands out Timeline 01, 02 … skipping names in use (case-insensitive)", async () => {
    const { nextSequenceName } = await import("../src/plugins/studio/SequenceTabs");
    expect(nextSequenceName([])).toBe("Timeline 01");
    expect(nextSequenceName(["Timeline 01", "timeline 02", "My cut"])).toBe("Timeline 03");
    expect(nextSequenceName(["Timeline 02"])).toBe("Timeline 01");
    expect(nextSequenceName([], "Sequence")).toBe("Sequence 01");
  });
});
