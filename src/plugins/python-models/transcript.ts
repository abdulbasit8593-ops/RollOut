/**
 * Pure transcript helpers (PY-3): the shapes the worker returns, the word
 * under a time, SRT rendering (from the worker's segments, or from the words
 * when a segment is missing), and the source-video fields a transcript card
 * mirrors. No DOM, no store — tested directly.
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

/** group words into subtitle lines: a new line after `maxChars`, a pause over `gapSec`, or `maxSec` of speech */
export function linesFromWords(words: Word[], opts: { maxChars?: number; gapSec?: number; maxSec?: number } = {}): Segment[] {
  const maxChars = opts.maxChars ?? 42;
  const gap = opts.gapSec ?? 0.8;
  const maxSec = opts.maxSec ?? 5;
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
    if (last && (w.start - last.end > gap || text.length + 1 + w.text.length > maxChars || w.end - cur[0].start > maxSec)) flush();
    cur.push(w);
  }
  flush();
  return out;
}

/** SubRip text: the worker's segments when it has them, else lines built from the words */
export function toSrt(t: { words: Word[]; segments?: Segment[] }): string {
  const lines = t.segments && t.segments.length > 0 ? t.segments : linesFromWords(t.words);
  return lines.map((s, i) => `${i + 1}\n${fmtSrtTime(s.start)} --> ${fmtSrtTime(s.end)}\n${s.text}\n`).join("\n");
}

/** the media fields a transcript card mirrors from its source video — a REFERENCE to the same bytes, never a copy (I16) */
export const MIRRORED_FIELDS = ["path", "blobKey", "ephemeral", "posterKey", "width", "height", "durationSec", "mediaDurationSec", "avgColor"] as const;

export function mirrorMedia(src: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of MIRRORED_FIELDS) if (src[k] !== undefined) out[k] = src[k];
  return out;
}
