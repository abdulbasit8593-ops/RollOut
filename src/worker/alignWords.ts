/**
 * Word alignment (FR-LOC-04): the script's own words, in order, each given the
 * time of the heard word it matches. Pure text work over the recogniser's words
 * (no model, no worker): a word-level edit-distance alignment where case,
 * punctuation and apostrophes do not count. An unmatched script word gets a
 * time interpolated between its matched neighbours.
 */
export interface HeardWord {
  text: string;
  start: number;
  end: number;
  prob?: number;
}
export interface AlignedWord {
  index: number;
  text: string;
  start: number;
  end: number;
  matched: boolean;
}

/** the word as compared: lower case, letters and digits only ("Don't," = "dont") */
export function normalizeWord(w: string): string {
  return w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** a word with no time at either end of the script gets this much room */
const EDGE_WORD_SEC = 0.3;

export function alignWords(script: string, heard: readonly HeardWord[]): { words: AlignedWord[]; matchedShare: number } {
  const texts = script.split(/\s+/).filter((t) => normalizeWord(t) !== "");
  const a = texts.map(normalizeWord);
  const h = heard.map((w) => normalizeWord(w.text));
  const n = a.length;
  const m = h.length;
  if (n === 0) return { words: [], matchedShare: 0 };

  // edit-distance table: match 0, substitute / insert / delete 1
  const cols = m + 1;
  const d = new Uint32Array((n + 1) * cols);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) {
    d[i * cols] = i;
    for (let j = 1; j <= m; j++) {
      const diag = d[(i - 1) * cols + j - 1] + (a[i - 1] === h[j - 1] ? 0 : 1);
      d[i * cols + j] = Math.min(diag, d[(i - 1) * cols + j] + 1, d[i * cols + j - 1] + 1);
    }
  }
  // walk back from the corner; a diagonal step on equal words is a match
  const heardOf: number[] = new Array(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const equal = a[i - 1] === h[j - 1];
    if (d[i * cols + j] === d[(i - 1) * cols + j - 1] + (equal ? 0 : 1)) {
      if (equal) heardOf[i - 1] = j - 1;
      i--;
      j--;
    } else if (d[i * cols + j] === d[(i - 1) * cols + j] + 1) i--;
    else j--;
  }

  const words: AlignedWord[] = texts.map((text, k) => {
    const hj = heardOf[k];
    return hj >= 0 ? { index: k, text, start: heard[hj].start, end: heard[hj].end, matched: true } : { index: k, text, start: 0, end: 0, matched: false };
  });
  const matchedCount = words.filter((w) => w.matched).length;

  // fill each run of unmatched words between its matched neighbours
  let k = 0;
  while (k < n) {
    if (words[k].matched) {
      k++;
      continue;
    }
    let e = k;
    while (e + 1 < n && !words[e + 1].matched) e++;
    const count = e - k + 1;
    const prev = k > 0 ? words[k - 1] : null;
    const next = e + 1 < n ? words[e + 1] : null;
    let from: number;
    let to: number;
    if (prev && next) {
      from = prev.end;
      to = Math.max(next.start, from);
    } else if (next) {
      to = next.start;
      from = Math.max(0, to - EDGE_WORD_SEC * count);
    } else if (prev) {
      from = prev.end;
      to = from + EDGE_WORD_SEC * count;
    } else if (m > 0) {
      from = heard[0].start;
      to = heard[m - 1].end;
    } else {
      from = 0;
      to = 0;
    }
    const step = (to - from) / count;
    for (let t = 0; t < count; t++) {
      words[k + t].start = round3(from + step * t);
      words[k + t].end = round3(from + step * (t + 1));
    }
    k = e + 1;
  }
  return { words, matchedShare: matchedCount / n };
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
