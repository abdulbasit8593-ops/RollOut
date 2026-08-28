/**
 * The palette's matcher — tiny on purpose (no dependency). Subsequence
 * match with bonuses for hits at word/segment starts and adjacency.
 */
import type { z } from "zod";

/** 0 = no match; higher = better. An empty query matches everything equally. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 1;
  let ti = 0;
  let score = 0;
  let prev = -2;
  for (const ch of q) {
    const at = t.indexOf(ch, ti);
    if (at === -1) return 0;
    const wordStart = at === 0 || /[\s._-]/.test(t[at - 1]);
    score += 1 + (wordStart ? 2 : 0) + (at === prev + 1 ? 1 : 0);
    prev = at;
    ti = at + 1;
  }
  return score / (1 + t.length / 50);
}

/** True when the command runs with no parameters at all ({} parses). */
export function paramsLess(schema: z.ZodType): boolean {
  return schema.safeParse({}).success;
}
