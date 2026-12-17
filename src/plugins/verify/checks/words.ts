/** Word handling shared by the two sound checks (pure). */

/** lower case, apostrophes and punctuation removed, digits kept as written */
export function normaliseWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export interface Alignment {
  distance: number;
  missing: string[];
  extra: string[];
}

/** Levenshtein over word arrays, with a trace-back: script words not heard (missing, incl. wrong words) and heard words not in the script (extra) */
export function alignWords(script: string[], heard: string[]): Alignment {
  const n = script.length, m = heard.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => [i, ...new Array<number>(m).fill(0)]);
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (script[i - 1] === heard[j - 1] ? 0 : 1));
  const missing: string[] = [], extra: string[] = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (script[i - 1] === heard[j - 1] ? 0 : 1)) {
      if (script[i - 1] !== heard[j - 1]) {
        missing.push(script[i - 1]);
        extra.push(heard[j - 1]);
      }
      i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      missing.push(script[i - 1]);
      i--;
    } else {
      extra.push(heard[j - 1]);
      j--;
    }
  }
  return { distance: d[n][m], missing: missing.reverse(), extra: extra.reverse() };
}
