/**
 * The export's PURE half (2026-09-16): what range and which clips an export
 * covers, the recorder MIME the WebView can produce, the WAV encoder, the
 * timing maths — no DOM (tests/studio.export.test.ts). The DOM half that
 * plays and records lives in exportRender.ts.
 */
import { clipEnd, docDuration, type TimelineDoc } from "./model";

export type ExportWhat = "timeline" | "selection";
export type ExportInclude = "video+audio" | "video" | "audio";

export interface ExportPlan {
  /** the document the export renders — the selection alone when asked, else the whole one */
  doc: TimelineDoc;
  fromSec: number;
  toSec: number;
  include: ExportInclude;
}

/** what an export covers: the whole timeline (inside its In / Out points when set) or the selected clips alone, from their first start to their last end */
export function planExport(doc: TimelineDoc, what: ExportWhat, include: ExportInclude, selection: string[]): ExportPlan {
  if (what === "selection") {
    const keep = new Set(selection);
    const tracks = doc.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => keep.has(c.id)) })).filter((t) => t.clips.length > 0);
    const clips = tracks.flatMap((t) => t.clips);
    if (clips.length === 0) throw new Error("nothing selected");
    const fromSec = Math.min(...clips.map((c) => c.startSec));
    const toSec = Math.max(...clips.map((c) => clipEnd(c)));
    return { doc: { ...doc, tracks, inSec: undefined, outSec: undefined }, fromSec, toSec, include };
  }
  const end = docDuration(doc);
  const fromSec = doc.inSec ?? 0;
  const toSec = doc.outSec ?? end;
  if (toSec - fromSec <= 0) throw new Error("the timeline is empty");
  return { doc, fromSec, toSec, include };
}

/** the recorder MIME the WebView can write, best first: MP4 (H.264 + AAC) when it can, else WebM (VP9 / VP8 + Opus) */
export function pickRecorderMime(supports: (mime: string) => boolean, include: ExportInclude): { mime: string; ext: string } | null {
  const audio = include !== "video";
  const candidates =
    include === "audio"
      ? [
          { mime: "audio/webm;codecs=opus", ext: "webm" },
          { mime: "audio/webm", ext: "webm" },
        ]
      : [
          { mime: audio ? "video/mp4;codecs=avc1.42E01E,mp4a.40.2" : "video/mp4;codecs=avc1.42E01E", ext: "mp4" },
          { mime: audio ? "video/mp4" : "video/mp4", ext: "mp4" },
          { mime: audio ? "video/webm;codecs=vp9,opus" : "video/webm;codecs=vp9", ext: "webm" },
          { mime: audio ? "video/webm;codecs=vp8,opus" : "video/webm;codecs=vp8", ext: "webm" },
          { mime: "video/webm", ext: "webm" },
        ];
  for (const c of candidates) if (supports(c.mime)) return c;
  return null;
}

/** 16-bit PCM WAV from interleaved float channels — the audio-only export (exact, offline) */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const n = channels[0]?.length ?? 0;
  const ch = Math.max(1, channels.length);
  const bytes = 44 + n * ch * 2;
  const buf = new ArrayBuffer(bytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, bytes - 8, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c]?.[i] ?? 0));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  return new Uint8Array(buf);
}

/** a file name for the export */
/** a caller's path with the format's extension (replaced when it differs, appended when it has none) — the bytes decide the container, not the name */
export function exportPathFor(given: string, ext: string): string {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(given);
  if (m && m[1].toLowerCase() === ext.toLowerCase()) return given;
  return (m ? given.slice(0, -m[0].length) : given) + "." + ext;
}

export function exportFileName(docName: string, what: ExportWhat, include: ExportInclude, ext: string): string {
  const base = docName.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "timeline";
  const suffix = what === "selection" ? "-selection" : "";
  const kind = include === "audio" ? "-audio" : include === "video" ? "-video" : "";
  return `${base}${suffix}${kind}.${ext}`;
}

/** where a clip's audio sits in an offline mix: the buffer offset and length to play, and when to start it (seconds) */
export function audioSegment(clip: { startSec: number; inSec: number; outSec: number; speed: number }, fromSec: number, toSec: number): { at: number; offset: number; duration: number } | null {
  const end = clipEnd(clip);
  const s = Math.max(clip.startSec, fromSec);
  const e = Math.min(end, toSec);
  if (e - s <= 0) return null;
  const skipped = s - clip.startSec; // timeline seconds cut off the clip's head
  return { at: s - fromSec, offset: clip.inSec + skipped * clip.speed, duration: (e - s) * clip.speed };
}
