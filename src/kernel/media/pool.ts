/**
 * The Studio pool (Phase 5, P5.4.3/G11; audio joined 2026-09-17): every ready video (and audio card) on the canvas as a
 * MediaHandle + facts, computed by ONE kernel selector that FlowCanvas's
 * context menu, the `library.sendNodeToLibrary` guard and (Phase 9) the
 * Studio all share. Piled cards are included — a pile is a layout fact, not a
 * media fact.
 *
 * MEDIA READINESS IS A FACT, NOT A WORD (the node status standard R5):
 * `isMediaReady(node)` = the card names its bytes (`handleOf`), its metadata
 * has been read (no `needsProbe`) and it is not broken (no `unreadable`).
 * Every "can this card's media be used?" question in the app asks it (or the
 * isReady* predicates built on it) — nobody compares a status word.
 *
 * THE LEGACY BRANCH (until the v11 migration of step S8 deletes it): cards
 * saved or written by writers that have not converted yet still carry a
 * `data.status` word. A word other than the old ready word vetoes readiness
 * (a "processing" asset, a "generating" result); the ready word defers to the
 * facts, so a card that says ready but names no bytes is NOT ready — the
 * same answer the facts give once the words are gone.
 *
 * Handle resolution: `blobKey` → blob (generated clips, blob-backed assets
 * with `path: ""`), `ephemeral` → the session URL, else the disk path.
 */
import type { MediaHandle, MediaMeta } from "../protocol/media";

export interface PoolNode {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}

export interface PoolEntry {
  nodeId: string;
  /** "genVideo" or "asset" — a Studio card labels a generated clip's duration as REQUESTED (Phase 9, L9) */
  nodeType: string;
  /** the card's display name (falls back to the node id) */
  name: string;
  handle: MediaHandle;
  meta: MediaMeta;
}

interface VideoData {
  kind?: string;
  name?: string;
  blobKey?: string;
  path?: string;
  ephemeral?: boolean;
  posterKey?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  avgColor?: string;
  contentHash?: string;
  tags?: string[];
  categories?: string[];
}

/** The media facts a card carries (data about the bytes — never a lifecycle word). */
export interface MediaFacts {
  blobKey?: string;
  path?: string;
  ephemeral?: boolean;
  /** the metadata has not been read yet (written at ingest, deleted by a successful probe settle) */
  needsProbe?: true;
  /** a probe failed: the bytes cannot be read */
  unreadable?: true;
}

/**
 * The card's media facts are settled: its metadata has been read and the
 * bytes are not broken. The handle is NOT checked here (a mirrored sound card
 * may draw its source's bytes) — `isMediaReady` adds it.
 */
export function isMediaSettled(data: Record<string, unknown> | null | undefined): boolean {
  const d = data ?? {};
  // LEGACY (S4–S7; S8's v11 migration removes the words and this branch): an old status word other than ready vetoes
  if (typeof d.status === "string" && d.status !== "ready") return false;
  return d.needsProbe !== true && d.unreadable !== true;
}

/** Usable media: a handle, metadata read, not broken. NOT a status. */
export function isMediaReady(n: PoolNode): boolean {
  const d = (n.data ?? {}) as MediaFacts & Record<string, unknown>;
  return handleOf(d) !== null && isMediaSettled(d);
}

/** A video card (generated or dropped) with usable media — the one predicate everybody uses. */
export function isReadyVideo(n: PoolNode): boolean {
  if (!isMediaReady(n)) return false;
  const d = n.data as VideoData;
  return n.type === "genVideo" || (n.type === "asset" && d.kind === "video");
}

/** 2026-09-17: a READY audio card — a card that says `kind: "audio"` (the python-models Audio card mirrors its video's bytes; an audio asset from the Library) */
export function isReadyAudio(n: PoolNode): boolean {
  return isMediaReady(n) && (n.data as VideoData).kind === "audio";
}

/** 2026-09-18: a READY image card — a generated image or an image asset (the timelines take image clips; the Media pane lists them) */
export function isReadyImage(n: PoolNode): boolean {
  if (!isMediaReady(n)) return false;
  const d = n.data as VideoData;
  return n.type === "genImage" || (n.type === "asset" && d.kind === "image");
}

/** Where the bytes are, as a handle — null when the card names no source. */
export function handleOf(d: { blobKey?: string; path?: string; ephemeral?: boolean }): MediaHandle | null {
  if (d.blobKey) return { src: "blob", key: d.blobKey };
  if (!d.path) return null;
  return d.ephemeral ? { src: "ephemeral", url: d.path } : { src: "file", path: d.path };
}

export function readyVideoPool(nodes: readonly PoolNode[]): PoolEntry[] {
  const out: PoolEntry[] = [];
  for (const n of nodes) {
    const audio = isReadyAudio(n);
    const image = !audio && isReadyImage(n);
    if (!isReadyVideo(n) && !audio && !image) continue;
    const d = n.data as VideoData;
    const handle = handleOf(d);
    if (!handle) continue;
    const meta: MediaMeta = { kind: audio ? "audio" : image ? "image" : "video" }; // 2026-09-17: sound rides the pool too; 2026-09-18: pictures too
    if (d.durationSec !== undefined) meta.durationSec = d.durationSec;
    if (d.width) meta.width = d.width;
    if (d.height) meta.height = d.height;
    if (d.avgColor) meta.avgColor = d.avgColor;
    if (d.posterKey) meta.posterKey = d.posterKey;
    if (d.contentHash) meta.contentHash = d.contentHash;
    if (Array.isArray(d.tags) && d.tags.length) meta.tags = d.tags.filter((t): t is string => typeof t === "string");
    if (Array.isArray(d.categories) && d.categories.length) meta.categories = d.categories.filter((c): c is string => typeof c === "string");
    out.push({ nodeId: n.id, nodeType: n.type ?? "unknown", name: d.name ?? n.id, handle, meta });
  }
  return out;
}

/** The pool's identity for change detection: the pool's node ids, sorted (exactly what `readyVideoPool` contains). */
export function poolIds(nodes: readonly PoolNode[]): string[] {
  return readyVideoPool(nodes)
    .map((e) => e.nodeId)
    .sort();
}
