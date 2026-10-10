/**
 * Pure transcript helpers (PY-3): the shapes the worker returns, the word
 * under a time, the subtitle cues built from the words (`cuesFromWords` — the
 * one rule for every model), SRT rendering (the cues, or word by word), and the
 * source-video fields the Audio card mirrors. No DOM, no store — tested directly.
 */
export interface Word {
  text: string;
  start: number;
  end: number;
  prob?: number;
}

export interface Segment {
  start: number;
  end: number;
  text: string;
}

export interface TranscriptResult {
  language: string;
  languageProb?: number;
  durationSec: number;
  model: string;
  device?: string;
  computeType?: string;
  vocalsSeparated?: boolean;
  words: Word[];
  segments: Segment[];
}

/** the index of the word spoken at `t` (the last word that started at or before t and has not ended), or -1 */
export function wordIndexAt(words: Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best < 0) return -1;
  return t <= words[best].end + 0.05 ? best : -1;
}

export function fmtSrtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
}

/** a word that ends a sentence (". ? ! …", a closing quote or bracket after it) */
const SENTENCE_END = /[.?!…]["'”’)\]]*$/;

export interface CueOptions {
  /** a cue never exceeds this many characters (42 is a subtitle line) */
  maxChars?: number;
  /** a silence longer than this (seconds) starts a new cue */
  gapSec?: number;
  /** a cue never lasts longer than this (seconds) */
  maxSec?: number;
  /** a sentence end (". ? !") ends the cue */
  sentences?: boolean;
}

/**
 * The subtitle CUES, built from the words so every model's captions read the same: a new cue after a sentence end,
 * after a pause over `gapSec`, past `maxChars` or past `maxSec` of speech. A cue starts when its first word starts
 * and ends when its last word ends — the words keep their own times (`data.words`) for the word-by-word views.
 */
export function cuesFromWords(words: Word[], opts: CueOptions = {}): Segment[] {
  const maxChars = opts.maxChars ?? 42;
  const gap = opts.gapSec ?? 0.8;
  const maxSec = opts.maxSec ?? 5;
  const sentences = opts.sentences ?? true;
  const out: Segment[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (cur.length === 0) return;
    out.push({ start: cur[0].start, end: cur[cur.length - 1].end, text: cur.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim() });
    cur = [];
  };
  for (const w of words) {
    const last = cur[cur.length - 1];
    const text = cur.map((x) => x.text).join(" ");
    if (last && (w.start - last.end > gap || text.length + 1 + w.text.length > maxChars || w.end - cur[0].start > maxSec || (sentences && SENTENCE_END.test(last.text)))) flush();
    cur.push(w);
  }
  flush();
  return out;
}

/** @deprecated the old name of `cuesFromWords` (no sentence rule) — kept for one release */
export const linesFromWords = (words: Word[], opts: Omit<CueOptions, "sentences"> = {}): Segment[] => cuesFromWords(words, { ...opts, sentences: false });

/** every word as its own cue: the exact moment each word was spoken (the word-by-word .srt) */
export function wordCues(words: Word[]): Segment[] {
  return words.map((w) => ({ start: w.start, end: Math.max(w.end, w.start + 0.04), text: w.text }));
}

const renderSrt = (cues: readonly Segment[]): string => cues.map((s, i) => `${i + 1}\n${fmtSrtTime(s.start)} --> ${fmtSrtTime(s.end)}\n${s.text}\n`).join("\n");

/**
 * SubRip text. `words: true` renders one cue per WORD (its start and end); otherwise the cues — the stored
 * segments when there are any (the executor stores `cuesFromWords`), else cues built from the words now.
 */
export function toSrt(t: { words: Word[]; segments?: Segment[] }, opts: { words?: boolean } = {}): string {
  if (opts.words) return renderSrt(wordCues(t.words));
  const cues = t.segments && t.segments.length > 0 ? t.segments : cuesFromWords(t.words);
  return renderSrt(cues);
}

/** the media fields a transcript card mirrors from its source video — a REFERENCE to the same bytes, never a copy (I16) */
export const MIRRORED_FIELDS = ["path", "blobKey", "ephemeral", "posterKey", "width", "height", "durationSec", "mediaDurationSec", "avgColor"] as const;

export function mirrorMedia(src: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of MIRRORED_FIELDS) if (src[k] !== undefined) out[k] = src[k];
  return out;
}
