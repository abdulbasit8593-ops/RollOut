/**
 * The Captions card's STILL body (the node standard S7): what a transcription
 * produced, as a subtitle file would show it — the first lines of the SRT
 * (time → text), and a foot saying how many cues there are and where the
 * `.srt` file was written. The card is NOT a video: it carries the words,
 * the segments and the file path, nothing of the source's media. The shell
 * draws the box, the bar header with the language / word-count / vocals chip
 * (chips.ts), the note badge and the ports.
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook; at most seven
 * elements (the lines are `<li>`s with the time in a data attribute drawn by
 * CSS). The live body (CaptionsLive.tsx) is the same plus Copy SRT / Save .srt.
 */
import type { BodyProps } from "../../../canvas/shell/types";
import { linesFromWords, type Segment, type Word } from "../transcript";

/** how many subtitle lines the still shows (the box holds three under the header, inside the still budget) */
export const CAPTION_PREVIEW_LINES = 3;

export interface CaptionsView {
  /** the subtitle cues: the worker's segments, else lines built from the words */
  cues: readonly Segment[];
  words: number;
  /** the `.srt` file the transcription wrote, when it could */
  srtPath: string | null;
}

const NO_CUES: readonly Segment[] = Object.freeze([]);

/** a cue's start as m:ss (an hour-long clip reads h:mm:ss) — whole seconds, what a subtitle list shows (pure) */
export function cueTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** the card's cues, word count and file (pure) */
export function captionsView(d: Readonly<Record<string, unknown>>): CaptionsView {
  const words = Array.isArray(d.words) ? (d.words as Word[]) : [];
  const segs = Array.isArray(d.segments) && d.segments.length > 0 ? (d.segments as Segment[]) : words.length ? linesFromWords(words) : NO_CUES;
  return { cues: segs, words: words.length, srtPath: typeof d.srtPath === "string" && d.srtPath ? d.srtPath : null };
}

/** the foot's words: "36 cues · saved as clip.srt" / "36 cues · SRT" / "no words" (pure) */
export function captionsFoot(v: CaptionsView): string {
  if (v.cues.length === 0) return v.words ? `${v.words} words` : "no words";
  const n = `${v.cues.length} ${v.cues.length === 1 ? "cue" : "cues"}`;
  if (!v.srtPath) return `${n} · SRT`;
  const file = v.srtPath.split(/[\\/]/).pop() ?? v.srtPath;
  return `${n} · ${file}`;
}

export function CaptionLines({ cues, lines = CAPTION_PREVIEW_LINES }: { cues: readonly Segment[]; lines?: number }) {
  return (
    <ol className="py-cap-lines">
      {cues.slice(0, lines).map((c, i) => (
        <li key={i} data-t={cueTime(c.start)}>
          {c.text}
        </li>
      ))}
    </ol>
  );
}

export function CaptionsStill({ data }: BodyProps) {
  const v = captionsView(data);
  return (
    <div className="py-cap">
      {v.cues.length > 0 ? <CaptionLines cues={v.cues} /> : <div className="py-cap-empty">No words were recognized.</div>}
      <div className="py-cap-foot" title={v.srtPath ?? undefined}>
        {captionsFoot(v)}
      </div>
    </div>
  );
}
