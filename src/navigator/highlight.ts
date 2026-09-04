/**
 * Match highlighting for the Navigator (FP1-4): split a row's name into
 * plain and highlighted segments for the search tokens, case-insensitive,
 * overlapping hits merged. Pure — the panel maps segments to <mark>.
 */
export interface Segment {
  text: string;
  hit: boolean;
}

export function highlightSegments(text: string, tokens: readonly string[]): Segment[] {
  if (!text) return [];
  const terms = tokens.filter(Boolean);
  if (terms.length === 0) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const hits: [number, number][] = [];
  for (const t of terms) {
    const needle = t.toLowerCase();
    let from = 0;
    for (;;) {
      const i = lower.indexOf(needle, from);
      if (i < 0) break;
      hits.push([i, i + needle.length]);
      from = i + Math.max(1, needle.length);
    }
  }
  if (hits.length === 0) return [{ text, hit: false }];
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const h of hits) {
    const last = merged[merged.length - 1];
    if (last && h[0] <= last[1]) last[1] = Math.max(last[1], h[1]);
    else merged.push([h[0], h[1]]);
  }
  const out: Segment[] = [];
  let pos = 0;
  for (const [a, b] of merged) {
    if (a > pos) out.push({ text: text.slice(pos, a), hit: false });
    out.push({ text: text.slice(a, b), hit: true });
    pos = b;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}
