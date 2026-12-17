/**
 * Searching described clips (FR-LIB-04) — pure. Every query word found in a
 * field adds to the score (a word in the name counts most); `kind`, `brand`,
 * `product` and `minQuality` are filters. No store, no DOM.
 */
import type { ClipDescription, LibraryItem } from "./types";

export interface SearchQuery {
  words?: string;
  kind?: "video" | "image" | "audio";
  brand?: string;
  product?: string;
  minQuality?: number;
}

export interface SearchHit {
  item: LibraryItem;
  score: number;
}

const lower = (s: string | undefined): string => (s ?? "").toLowerCase();

/** the text of every described field, parts included */
export function descFields(d: ClipDescription): string[] {
  const one = (f: { shows: string; who: string; product: string; action: string; place: string; goodFor: string[]; warnings: string[] }) => [f.shows, f.who, f.product, f.action, f.place, ...f.goodFor, ...f.warnings];
  return [...one(d), ...(d.brand ? [d.brand] : []), ...d.parts.flatMap(one)];
}

/** how well one item answers the words: 3 per word in the name, 2 per word in a described field, 1 per word in the free description / tags / categories; 0 = a word is missing */
export function scoreItem(item: LibraryItem, words: readonly string[]): number {
  if (words.length === 0) return 0;
  const name = lower(item.name);
  const fields = item.desc ? descFields(item.desc).map(lower) : [];
  const loose = [item.description, ...item.tags, ...item.categories].map(lower);
  let score = 0;
  for (const w of words) {
    let s = 0;
    if (name.includes(w)) s += 3;
    if (fields.some((f) => f.includes(w))) s += 2;
    if (loose.some((f) => f.includes(w))) s += 1;
    if (s === 0) return 0; // every word must be found somewhere
    score += s;
  }
  return score;
}

/** the best clips first; with no words the order is quality, then stars, then the newest */
export function searchItems(items: readonly LibraryItem[], q: SearchQuery): SearchHit[] {
  const words = lower(q.words).split(/\s+/).filter(Boolean);
  const out: SearchHit[] = [];
  for (const item of items) {
    if (q.kind && (item.mediaKind ?? "video") !== q.kind) continue;
    if (q.brand && lower(item.desc?.brand) !== lower(q.brand)) continue;
    if (q.product && !lower(item.desc?.product).includes(lower(q.product))) continue;
    if (q.minQuality !== undefined && (item.desc?.quality ?? 0) < q.minQuality) continue;
    const score = scoreItem(item, words);
    if (words.length > 0 && score === 0) continue;
    out.push({ item, score });
  }
  return out.sort((a, b) => b.score - a.score || (b.item.desc?.quality ?? 0) - (a.item.desc?.quality ?? 0) || b.item.stars - a.item.stars || b.item.addedAt - a.item.addedAt || a.item.id.localeCompare(b.item.id));
}
