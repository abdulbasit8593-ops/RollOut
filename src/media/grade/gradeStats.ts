/**
 * The grade pipeline's instruments (FP1-3, plan decision 11) — plain counters
 * the renderer, the LUT cache and the thumbnail LRU update, read by the media
 * service's `stats()` (wired in src/media/mediaWiring.ts, so the kernel never
 * imports this folder) and shown on the Processes tab's Media card.
 * `contexts` is I17's instrument: it must read ≤ 1 app-wide.
 */
import type { GradeStatsView } from "../../kernel/media/mediaService";

const s = { bakeMs: 0, frameMs: 0, posters: 0, contexts: 0, contextLosses: 0 };

/** the last LUT bake, in ms (the spec's budget is 5 ms; ≈4 ms plain, ≈10 ms with an HSL range active, measured warm) */
export function noteBake(ms: number): void {
  s.bakeMs = Math.round(ms * 100) / 100;
}

/** an exponential moving average of the draw cost (upload + passes), in ms */
export function noteFrame(ms: number): void {
  s.frameMs = s.frameMs === 0 ? ms : s.frameMs * 0.9 + ms * 0.1;
}

export function setGradedPosters(n: number): void {
  s.posters = n;
}

export function noteContextCreated(): void {
  s.contexts += 1;
}

export function noteContextLost(): void {
  s.contextLosses += 1;
}

export function gradeStats(): GradeStatsView & { contextLosses: number } {
  return { bakeMs: s.bakeMs, frameMs: Math.round(s.frameMs * 100) / 100, posters: s.posters, contexts: s.contexts, contextLosses: s.contextLosses };
}

/** tests only */
export function resetGradeStats(): void {
  s.bakeMs = 0;
  s.frameMs = 0;
  s.posters = 0;
  s.contexts = 0;
  s.contextLosses = 0;
}
