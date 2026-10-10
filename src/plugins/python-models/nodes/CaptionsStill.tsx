/**
 * The Captions card's STILL body (the node standard S7): what a transcription
 * produced, as a subtitle file would show it — the first lines of the SRT
 * (time → text), and a foot saying how many cues there are and where the
 * `.srt` file was written. The card is NOT a video: it carries the words,
 * the cues and the file paths, nothing of the source's media. The shell
 * draws the box, the bar header with the language / word-count / vocals chip
 * (chips.ts) and the ports.
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook; at most seven
 * elements (the lines are `<li>`s with the time in a data attribute drawn by
 * CSS). The live body (CaptionsLive.tsx) is the same list, scrollable and
 * complete, with a Cues | Words switch and Copy / Save menus in the foot.
 */
import type { BodyProps } from "../../../canvas/shell/types";
import { cuesFromWords, type Segment, type Word } from "../transcript";

/** how many subtitle lines the still shows (the box holds three under the header, inside the still budget) */
export const CAPTION_PREVIEW_LINES = 3;

export interface CaptionsView {
  /** the subtitle cues: the stored segments (the executor's `cuesFromWords`), else cues built from the words now */
  cues: readonly Segment[];
  /** every word with its own start and end — the exact moment each was spoken */
  words: readonly Word[];
  /** the `.srt` file the transcription wrote, when it could */
  srtPath: string | null;
  /** the word-by-word `.words.srt` beside it, when it could be written */
  wordsSrtPath: string | null;
}

const NO_CUES: readonly Segment[] = Object.freeze([]);
const NO_WORDS: readonly Word[] = Object.freeze([]);

/** a cue's start as m:ss (an hour-long clip reads h:mm:ss) — whole seconds, what a subtitle list shows (pure) */
export function cueTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** a word's start to the hundredth of a second ("1:04.37") — the exact moment it was spoken (pure) */
export function wordTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  return `${cueTime(Math.floor(cs / 100))}.${String(cs % 100).padStart(2, "0")}`;
}

/** the card's cues, words and files (pure) */
export function captionsView(d: Readonly<Record<string, unknown>>): CaptionsView {
  const words = Array.isArray(d.words) ? (d.words as Word[]) : NO_WORDS;
  const segs = Array.isArray(d.segments) && d.segments.length > 0 ? (d.segments as Segment[]) : words.length ? cuesFromWords(words as Word[]) : NO_CUES;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return { cues: segs, words, srtPath: str(d.srtPath), wordsSrtPath: str(d.wordsSrtPath) };
}

/** the foot's words: "36 cues · clip.srt" / "36 cues · SRT" / "no words" (pure) */
export function captionsFoot(v: CaptionsView): string {
  if (v.cues.length === 0) return v.words.length ? `${v.words.length} words` : "no words";
  const n = `${v.cues.length} ${v.cues.length === 1 ? "cue" : "cues"}`;
  if (!v.srtPath) return `${n} · SRT`;
  const file = v.srtPath.split(/[\\/]/).pop() ?? v.srtPath;
  return `${n} · ${file}`;
}

/** the foot's tooltip: both files' paths (pure) */
export function captionsFiles(v: CaptionsView): string | undefined {
  const lines = [v.srtPath, v.wordsSrtPath].filter((p): p is string => !!p);
  return lines.length ? lines.join("\n") : undefined;
}

export function CaptionLines({ cues, lines = CAPTION_PREVIEW_LINES, className }: { cues: readonly Segment[]; lines?: number; className?: string }) {
  return (
    <ol className={`py-cap-lines${className ? ` ${className}` : ""}`}>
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
      <div className="py-cap-foot" title={captionsFiles(v)}>
        {captionsFoot(v)}
      </div>
    </div>
  );
}
