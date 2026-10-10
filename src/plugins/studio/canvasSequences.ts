/**
 * Canvas sequences (2026-09-17): timelines that live UNDER THE CANVAS. Every
 * video card gets its own (made the first time its timeline opens — the card
 * as the main clip, its trim and speed carried over, its sound inside the
 * clip like CapCut); the + makes free ones ("Timeline 01" …). They are
 * ordinary TimelineDocs tagged with `origin { canvasId, nodeId? }`, so every
 * studio.* command edits them; the Studio tab lists them in its Media pane as
 * COMPOUND entries (Subprojects) that drop onto a Studio timeline as compound
 * clips. The panel's UI state (open, which one shows) is this store; the
 * pure helpers are tested headless.
 */
import { create } from "zustand";
import { handleOf } from "../../kernel/media/pool";
import { newId } from "../../utils/ids";
import { effectiveSpeed, effectiveTrim, clipDuration as cardDuration } from "../../media/editSchema";
import { docDuration, mainTrack, type Clip, type CompoundContent, type TimelineDoc, type Track } from "./timeline/model";
import { addClip, createDoc, type ClipInput } from "./timeline/ops";
import { adjustOf, isIdentity } from "../../media/grade/schema";

const KEY = "bcv:canvas-timeline";

interface CanvasTimelineState {
  open: boolean;
  /** the canvas sequence the panel shows (null = the selected card's, or the first) */
  activeId: string | null;
  setOpen: (open: boolean) => void;
  setActive: (id: string | null) => void;
}

function readOpen(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "open";
  } catch {
    return false;
  }
}

export const useCanvasTimeline = create<CanvasTimelineState>((set) => ({
  open: readOpen(),
  activeId: null,
  setOpen: (open) => {
    try {
      localStorage.setItem(KEY, open ? "open" : "closed");
    } catch {
      /* private mode */
    }
    set({ open });
  },
  setActive: (activeId) => set({ activeId }),
}));

export interface CardLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

/** the card as a clip: its bytes by handle, its trim as the source window, its speed, its poster and name */
export function clipInputOfCard(card: CardLike): ClipInput | null {
  const d = card.data as { name?: string; posterKey?: string; blobKey?: string; path?: string; ephemeral?: boolean; durationSec?: number; mediaDurationSec?: number; trim?: { inSec: number; outSec: number }; speed?: number; adjust?: unknown };
  const handle = handleOf(d);
  if (!handle) return null;
  const duration = cardDuration(d) ?? undefined;
  const trim = effectiveTrim(d, duration ?? null);
  const audio = (d as { kind?: string }).kind === "audio";
  const image = !audio && ((d as { kind?: string }).kind === "image" || card.type === "genImage");
  const input: ClipInput = { kind: audio ? "audio" : image ? "image" : "video", handle, nodeId: card.id, name: d.name?.trim() || card.id, speed: image ? 1 : effectiveSpeed(d) };
  if (audio) {
    const v = (d as { volume?: number; muted?: boolean }).volume;
    if (typeof v === "number") input.volume = v;
    if ((d as { muted?: boolean }).muted) input.muted = true;
  }
  if (d.posterKey) input.posterKey = d.posterKey;
  if (!image) {
    if (duration) input.sourceDurationSec = duration;
    if (Number.isFinite(trim.inSec)) input.inSec = trim.inSec;
    if (Number.isFinite(trim.outSec)) input.outSec = trim.outSec;
  }
  if (card.type === "genVideo") input.requested = true;
  // 2026-10-11: the card's grade comes along, as its trim and speed do (identity or malformed = none)
  if (d.adjust !== undefined) {
    const a = adjustOf(d.adjust);
    if (!isIdentity(a)) input.adjust = a;
  }
  return input;
}

/** a new canvas sequence document (not yet stored): a card's own (its clip on the main track) or a free one */
export function buildCanvasSequence(p: { projectId: string; canvasId: string; name: string; card?: CardLike; now?: number; preview?: boolean }): TimelineDoc {
  const now = p.now ?? Date.now();
  let doc = createDoc({ id: newId("seq"), projectId: p.projectId, name: p.name, now, origin: { canvasId: p.canvasId, ...(p.card ? { nodeId: p.card.id } : {}), ...(p.preview ? { preview: true } : {}) } });
  if (p.card) {
    const input = clipInputOfCard(p.card);
    const track = input?.kind === "audio" ? doc.tracks.find((t) => t.kind === "audio") ?? mainTrack(doc)! : mainTrack(doc)!;
    if (input) doc = addClip(doc, track.id, input).doc;
  }
  return doc;
}

export const isCanvasSequence = (d: TimelineDoc): boolean => !!d.origin;
/**
 * 2026-09-18: the canvas sequences worth LISTING (the Studio's tabs, Media, the strip's row) — never a transient preview, and
 * for the OPEN canvas only a sequence CARD's document or a free timeline (a document whose card is gone or is a plain media
 * card is junk). Sequences of other canvases are listed as they are (their cards are not on hand to check).
 */
export function listedCanvasSequences(docs: readonly TimelineDoc[], open?: { canvasId: string | null; nodes: readonly { id: string; data: Record<string, unknown> }[] }): TimelineDoc[] {
  return docs.filter((d) => {
    if (!d.origin || d.origin.preview) return false;
    if (!open || d.origin.canvasId !== open.canvasId || !d.origin.nodeId) return true;
    return isSequenceCardDoc(d, open.nodes);
  });
}
/** a sequence CARD's document: the card names it back (`data.sequenceId`) — duck-typed, never the node type */
export const isSequenceCardDoc = (d: TimelineDoc, nodes: readonly { id: string; data: Record<string, unknown> }[]): boolean => !!d.origin?.nodeId && nodes.some((n) => n.id === d.origin!.nodeId && n.data.sequenceId === d.id);
/**
 * The strip's row (2026-09-18): the sequence CARDS of this canvas first (in creation order), then free timelines, then — last —
 * the transient preview of the clip being viewed (when there is one). A stale card-own sequence never shows.
 */
export function stripSequences(docs: readonly TimelineDoc[], canvasId: string | null, nodes: readonly { id: string; data: Record<string, unknown> }[]): TimelineDoc[] {
  const mine = docs.filter((d) => d.origin && d.origin.canvasId === canvasId);
  const cards = mine.filter((d) => !d.origin!.preview && isSequenceCardDoc(d, nodes)).sort((a, b) => a.createdAt - b.createdAt);
  const free = mine.filter((d) => !d.origin!.preview && !d.origin!.nodeId).sort((a, b) => a.createdAt - b.createdAt);
  const preview = mine.filter((d) => d.origin!.preview);
  return [...cards, ...free, ...preview];
}
export const canvasSequencesOf = (docs: readonly TimelineDoc[], canvasId: string | null): TimelineDoc[] => docs.filter((d) => d.origin && d.origin.canvasId === canvasId);
export const sequenceOfCard = (docs: readonly TimelineDoc[], canvasId: string | null, nodeId: string): TimelineDoc | undefined => docs.find((d) => d.origin && d.origin.canvasId === canvasId && d.origin.nodeId === nodeId);
/** the Studio tab's own sequences — the ones with no canvas origin */
export const studioSequencesOf = (docs: readonly TimelineDoc[]): TimelineDoc[] => docs.filter((d) => !d.origin);

/**
 * The sequence cards of the open canvas as ONE string, `nodeId:sequenceId` pairs joined with "," — the fold the
 * Studio's views hand the graph index (`useStructureDerived(seqCardFold, [])`), so it runs once per structure change,
 * never per drag frame. Duck-typed on `data.sequenceId` (never the sequence card's type id).
 */
export function seqCardFold(nodes: readonly { id: string; data: Record<string, unknown> }[]): string {
  let out = "";
  for (const n of nodes) {
    const sid = n.data.sequenceId;
    if (typeof sid !== "string") continue;
    out += `${out ? "," : ""}${n.id}:${sid}`;
  }
  return out;
}

/** seqCardFold's string back as the minimal card list `listedCanvasSequences` / `stripSequences` read */
export function seqCardsOf(key: string): { id: string; data: Record<string, unknown> }[] {
  return (key ? key.split(",") : []).map((pair) => ({ id: pair.split(":")[0], data: { sequenceId: pair.split(":")[1] } }));
}

/** a sequence as a compound-clip input: its tracks deep-copied with fresh ids, the span as the source, the first video's poster */
export function compoundInputOf(doc: TimelineDoc): ClipInput {
  const tracks: Track[] = doc.tracks.map((t) => ({ ...structuredClone(t), id: newId("trk"), main: undefined, locked: false, clips: t.clips.map((c) => ({ ...structuredClone(c), id: newId("clip"), keyframes: c.keyframes.map((k) => ({ ...k, id: newId("kf") })) })) }));
  const compound: CompoundContent = { tracks: tracks.map((t) => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) as Track) };
  const first = doc.tracks.flatMap((t) => t.clips).find((c) => c.posterKey);
  const span = Math.max(0.05, docDuration(doc));
  const input: ClipInput = { kind: "compound", name: doc.name, compound, outSec: span, sourceDurationSec: span, sequenceId: doc.id, linkedSequenceId: doc.id, linkedAt: doc.updatedAt };
  if (first?.posterKey) input.posterKey = first.posterKey;
  return input;
}

/** does `doc` hold (at any depth) a compound linked to `sequenceId`? — the cycle guard */
export function linksTo(doc: Pick<TimelineDoc, "tracks">, sequenceId: string): boolean {
  const walk = (tracks: readonly Track[]): boolean => tracks.some((t) => t.clips.some((c) => c.linkedSequenceId === sequenceId || (c.compound ? walk(c.compound.tracks) : false)));
  return walk(doc.tracks);
}

/**
 * The live link (2026-09-17): every compound whose source sequence changed
 * since it was taken gets the source's tracks again (fresh ids), its span
 * follows the source when it was whole, its trim stays when it was cut.
 * Returns the documents that changed (stamped `now`) — the store persists
 * them without a history step. A source that links back is skipped (no
 * ping-pong), and a document never refreshes from itself.
 */
export function refreshLinkedCompounds(docs: readonly TimelineDoc[], now: number, skipClipIds?: ReadonlySet<string>): TimelineDoc[] {
  const out: TimelineDoc[] = [];
  for (const doc of docs) {
    let changed = false;
    const tracks = doc.tracks.map((t) => {
      let tChanged = false;
      const clips = t.clips.map((c) => {
        if (c.kind !== "compound" || !c.linkedSequenceId || c.linkedSequenceId === doc.id || skipClipIds?.has(c.id)) return c; // 2026-09-20: a clip open as a composition is the user's — never overwritten under them
        const src = docs.find((d) => d.id === c.linkedSequenceId);
        if (!src || (c.linkedAt ?? 0) >= src.updatedAt || linksTo(src, doc.id)) return c;
        const fresh = compoundInputOf(src);
        const span = fresh.outSec ?? c.outSec;
        const whole = c.inSec === 0 && Math.abs(c.outSec - (c.sourceDurationSec ?? c.outSec)) < 0.01;
        tChanged = true;
        const next: Clip = { ...c, compound: fresh.compound, sourceDurationSec: span, outSec: whole ? span : Math.min(c.outSec, span), inSec: Math.min(c.inSec, Math.max(0, span - 0.05)), linkedAt: src.updatedAt, name: c.name === src.name ? c.name : c.name };
        if (fresh.posterKey) next.posterKey = fresh.posterKey;
        return next;
      });
      if (!tChanged) return t;
      changed = true;
      return { ...t, clips };
    });
    if (changed) out.push({ ...doc, tracks, updatedAt: now });
  }
  return out;
}

/** "seq:<id>" — how a canvas sequence rides a pool-style id list (a Media drag, studio.addClips / dropClips) */
export const SEQ_PREFIX = "seq:";
export const isSeqId = (id: string): boolean => id.startsWith(SEQ_PREFIX);
export const seqIdOf = (id: string): string => id.slice(SEQ_PREFIX.length);

/* ------------------------------------------------------------ captions: the words of a card (moved from the clip-timeline plugin) */

export interface Word {
  text: string;
  start: number;
  end: number;
  prob?: number;
}

const isWords = (v: unknown): v is Word[] => Array.isArray(v) && v.every((w) => w && typeof w === "object" && typeof (w as Word).start === "number" && typeof (w as Word).end === "number" && typeof (w as Word).text === "string");

/**
 * The words of a video card: its own (a Word-timeline card carries them), or
 * those of a card that transcribed it (any node whose data has `words` and
 * `sourceNodeId` = this card — duck-typed, no plugin literal). The newest
 * transcription wins when several exist.
 */
export function wordsFor(node: CardLike, nodes: readonly CardLike[]): Word[] {
  const owner = wordsOwnerOf(node, nodes);
  if (!owner) return [];
  return (owner === node.id ? node : nodes.find((n) => n.id === owner))!.data.words as Word[];
}

/** WHICH card holds `wordsFor(node, nodes)` — the node itself, the newest transcription of it, or null. A primitive, so the canvas strip can fold it once per structure change and read the words through that card's data. */
export function wordsOwnerOf(node: CardLike, nodes: readonly CardLike[]): string | null {
  if (isWords(node.data.words)) return node.id;
  let best: { id: string; at: number } | null = null;
  for (const n of nodes) {
    if (n.id === node.id || n.data.sourceNodeId !== node.id || !isWords(n.data.words)) continue;
    const at = typeof n.data.transcribedAt === "number" ? n.data.transcribedAt : 0;
    if (!best || at > best.at) best = { id: n.id, at };
  }
  return best?.id ?? null;
}

/** the index of the word spoken at t (a 50 ms grace after a word), or −1 */
export function wordAt(words: readonly Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (t < w.start) hi = mid - 1;
    else if (t > w.end + 0.05) lo = mid + 1;
    else return mid;
  }
  return -1;
}
