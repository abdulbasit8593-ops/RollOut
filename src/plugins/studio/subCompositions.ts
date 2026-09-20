/**
 * Compound clips opened in ISOLATION (2026-09-20, the user's vision: "a
 * compound clip must be openable by double-click as a separate composition,
 * edited in isolation, then back to the main timeline").
 *
 * An opened compound is an ordinary TimelineDoc tagged `sub { docId, clipId }`
 * — "I am the inside of compound clip `clipId` of document `docId`". It is
 * TRANSIENT: never persisted, never listed as a subproject; its tracks are a
 * copy of the clip's nested tracks and every change is written back into the
 * clip (a background patch on the parent — no history step there). The
 * moment something inside changes, the clip stops following the canvas
 * sequence it may have been linked to (`linkedSequenceId` goes): the user's
 * rule — once you edit the clips inside, the compound and the sequence are no
 * longer the same thing. Opening alone (and closing unchanged) keeps the link.
 *
 * Everything here is pure; the store arms the write-back (`armSubCompositionSync`).
 */
import { KernelError } from "../../kernel/protocol/errors";
import { docDuration, findClip, type Clip, type TimelineDoc, type Track } from "./timeline/model";

export const SUB_PREFIX = "sub:";
/** the opened composition's id — one per (document, clip), so a second double-click finds the open tab */
export const subIdOf = (parentId: string, clipId: string): string => `${SUB_PREFIX}${parentId}:${clipId}`;
export const isSubDoc = (d: Pick<TimelineDoc, "sub">): boolean => !!d.sub;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** a compound clip's inside as its own document (the parent's frame, fps and settings; the first video track is the main one) */
export function buildSubComposition(parent: TimelineDoc, clipId: string, now: number): TimelineDoc {
  const hit = findClip(parent, clipId);
  if (!hit || hit.clip.kind !== "compound" || !hit.clip.compound) {
    throw new KernelError("BAD_PARAMS", `"${clipId}" is not a compound clip of "${parent.name}".`, "Double-click a compound clip, or pass a compound clip's id (studio.getTimeline lists them).");
  }
  const tracks = structuredClone(hit.clip.compound.tracks) as Track[];
  if (!tracks.some((t) => t.main)) {
    const v = tracks.find((t) => t.kind === "video");
    if (v) v.main = true;
  }
  return {
    schemaVersion: parent.schemaVersion,
    id: subIdOf(parent.id, clipId),
    projectId: parent.projectId,
    name: hit.clip.name,
    fps: parent.fps,
    width: parent.width,
    height: parent.height,
    tracks,
    markers: [],
    settings: { ...parent.settings },
    sub: { docId: parent.id, clipId },
    createdAt: now,
    updatedAt: now,
  };
}

/** the nested shape a compound stores: no `main` flag, no undefined fields */
function nestedTracks(tracks: readonly Track[]): Track[] {
  return tracks.map((t) => Object.fromEntries(Object.entries(t).filter(([k, v]) => k !== "main" && v !== undefined)) as Track);
}

/**
 * The opened composition written back into its clip: the nested tracks and the
 * name follow, the span follows when the compound was whole (a trim it had
 * stays), the link to a canvas sequence is CUT. Null when nothing differs.
 */
export function writeBackSubComposition(parent: TimelineDoc, sub: TimelineDoc, now: number): TimelineDoc | null {
  if (!sub.sub || sub.sub.docId !== parent.id) return null;
  const hit = findClip(parent, sub.sub.clipId);
  if (!hit || hit.clip.kind !== "compound" || !hit.clip.compound) return null;
  const c = hit.clip;
  const tracks = nestedTracks(sub.tracks);
  if (c.name === sub.name && JSON.stringify(nestedTracks(c.compound!.tracks)) === JSON.stringify(tracks)) return null;
  const span = Math.max(0.05, round3(docDuration(sub)));
  const whole = c.inSec === 0 && Math.abs(c.outSec - (c.sourceDurationSec ?? c.outSec)) < 0.01;
  const next: Clip = { ...c, name: sub.name, compound: { tracks }, sourceDurationSec: span, outSec: whole ? span : Math.min(c.outSec, span), inSec: Math.min(c.inSec, Math.max(0, span - 0.05)) };
  delete next.linkedSequenceId; // detached: the clips inside were edited here
  delete next.linkedAt;
  const first = sub.tracks.flatMap((t) => t.clips).find((x) => x.posterKey);
  if (first?.posterKey) next.posterKey = first.posterKey;
  return { ...parent, tracks: parent.tracks.map((t) => (t.id === hit.track.id ? { ...t, clips: t.clips.map((x) => (x.id === c.id ? next : x)) } : t)), updatedAt: now };
}

/**
 * One pass of the write-back over every opened composition whose `updatedAt`
 * moved since it was last written (`synced` remembers; the caller keeps the
 * map). A parent that is itself an opened composition is stamped, so the next
 * pass carries the change one level up. Returns the changed parents.
 */
export function refreshSubCompositions(docs: readonly TimelineDoc[], now: number, synced: Map<string, number>): TimelineDoc[] {
  const pool = [...docs];
  const changed = new Map<string, TimelineDoc>();
  for (const sub of docs) {
    if (!sub.sub || synced.get(sub.id) === sub.updatedAt) continue;
    synced.set(sub.id, sub.updatedAt);
    const parent = pool.find((d) => d.id === sub.sub!.docId);
    if (!parent) continue;
    const next = writeBackSubComposition(parent, sub, now);
    if (!next) continue;
    pool[pool.indexOf(parent)] = next;
    changed.set(next.id, next);
  }
  return [...changed.values()];
}

/** opened compositions whose clip is gone (its document deleted, the clip removed or ungrouped) — they close themselves */
export function orphanSubCompositions(docs: readonly TimelineDoc[]): string[] {
  return docs
    .filter((d) => {
      if (!d.sub) return false;
      const parent = docs.find((p) => p.id === d.sub!.docId);
      const hit = parent ? findClip(parent, d.sub.clipId) : null;
      return !hit || hit.clip.kind !== "compound";
    })
    .map((d) => d.id);
}

/** the clips of `docs` that are open as compositions right now (a linked refresh must not overwrite what the user is editing) */
export function openCompoundClipIds(docs: readonly TimelineDoc[]): Set<string> {
  return new Set(docs.filter((d) => d.sub).map((d) => d.sub!.clipId));
}

/** the tab order: each document followed by its opened compositions (nested ones right after theirs); a composition whose parent is not listed comes last */
export function orderWithSubs(docs: readonly TimelineDoc[]): TimelineDoc[] {
  const listed = new Set(docs.map((d) => d.id));
  const under = (id: string): TimelineDoc[] => docs.filter((d) => d.sub?.docId === id).flatMap((d) => [d, ...under(d.id)]);
  const roots = [...docs.filter((d) => !d.sub), ...docs.filter((d) => d.sub && !listed.has(d.sub.docId))];
  return roots.flatMap((d) => [d, ...under(d.id)]);
}
