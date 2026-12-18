/**
 * The library's pure brain — no IO, no store, fully unit-tested. The dedupe
 * strategy follows the cascade every serious duplicate finder (fclones,
 * rmlint) uses: size first, then a hash of the file's head + tail + size.
 * Hashing only the head/tail keeps scans fast on multi-GB folders while
 * still uniquely fingerprinting video files (their encoded bytes differ
 * immediately unless the files really are identical).
 */
import type {
  LibraryFilters,
  LibraryItem,
  LibraryManifest,
  LibraryRoot,
} from "./types";
import { MANIFEST_NAME } from "./types";
export { visibleLibraryItems, visibleLibraryRoots } from "../../state/libraryAccess";

export const VIDEO_EXTS = ["mp4", "mov", "webm", "mkv", "m4v", "avi"];

export const IMAGE_EXTS = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"];

/** 2026-09-17: sound files belong to the library too */
export const AUDIO_EXTS = ["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus", "wma", "aiff"];

export function isVideoFile(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_EXTS.includes(ext);
}

/** Videos, images AND audio belong to the one library. */
export function isMediaFile(name: string): boolean {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_EXTS.includes(ext) || IMAGE_EXTS.includes(ext) || AUDIO_EXTS.includes(ext);
}

export function mediaKindOf(name: string): "video" | "image" | "audio" {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return IMAGE_EXTS.includes(ext) ? "image" : AUDIO_EXTS.includes(ext) ? "audio" : "video";
}

/** br_ + first 16 hex of the content hash — the portable, rename-proof id. */
export function buildId(hashHex: string): string {
  return `br_${hashHex.slice(0, 16)}`;
}

export function filenameStem(relPath: string): string {
  const base = relPath.split("/").pop() ?? relPath;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** What a scan hands the merge for every video file it fingerprinted. */
export interface ScanEntry {
  relPath: string; // forward slashes
  size: number;
  hash: string; // sha-256 hex of head+tail+size
}

/**
 * Merge one root's scan into the item map. Content rules:
 *  - the same bytes anywhere (this root, another root, a renamed copy)
 *    collapse into ONE item — extra copies just become extra locations
 *  - files that vanished from this root lose that location; an item with
 *    zero locations flips to `missing` but KEEPS all its metadata
 *  - brand-new ids adopt metadata from the root's sidecar manifest if the
 *    manifest knows them (this is what makes a folder portable)
 */
export function mergeScan(
  items: Record<string, LibraryItem>,
  rootId: string,
  entries: ScanEntry[],
  manifest: LibraryManifest | null,
  now: number,
): Record<string, LibraryItem> {
  const next: Record<string, LibraryItem> = {};
  // Drop this root's old locations — found files re-add themselves below.
  for (const [id, item] of Object.entries(items)) {
    next[id] = { ...item, locations: item.locations.filter((l) => l.rootId !== rootId) };
  }

  for (const entry of entries) {
    const id = buildId(entry.hash);
    const existing = next[id];
    if (existing) {
      const already = existing.locations.some(
        (l) => l.rootId === rootId && l.relPath === entry.relPath,
      );
      next[id] = {
        ...existing,
        size: entry.size,
        hash: entry.hash,
        locations: already
          ? existing.locations
          : [...existing.locations, { rootId, relPath: entry.relPath }],
        missing: false,
      };
      continue;
    }
    const fromManifest = manifest?.items[id];
    next[id] = {
      id,
      hash: entry.hash,
      size: entry.size,
      locations: [{ rootId, relPath: entry.relPath }],
      name: fromManifest?.name ?? filenameStem(entry.relPath),
      mediaKind: mediaKindOf(entry.relPath),
      description: fromManifest?.description ?? "",
      categories: fromManifest?.categories ?? [],
      tags: fromManifest?.tags ?? [],
      stars: fromManifest?.stars ?? 0,
      color: fromManifest?.color ?? null,
      durationSec: fromManifest?.durationSec,
      width: fromManifest?.width,
      height: fromManifest?.height,
      edit: fromManifest?.edit,
      desc: fromManifest?.desc,
      uses: fromManifest?.uses,
      addedAt: fromManifest?.addedAt ?? now,
      updatedAt: fromManifest?.updatedAt ?? now,
      missing: false,
    };
  }

  // Anything left with no location anywhere is missing (metadata preserved).
  for (const [id, item] of Object.entries(next)) {
    if (item.locations.length === 0) next[id] = { ...item, missing: true };
  }
  return next;
}

/** Drop a root entirely; items stranded without locations become missing. */
export function dropRoot(
  items: Record<string, LibraryItem>,
  rootId: string,
): Record<string, LibraryItem> {
  // New policy: removing a directory removes its items outright — no more
  // armies of "file offline" ghosts. Items whose bytes live in the app
  // (canvas-published, mediaBlobKey) survive with the location dropped.
  const next: Record<string, LibraryItem> = {};
  for (const [id, item] of Object.entries(items)) {
    const locations = item.locations.filter((l) => l.rootId !== rootId);
    if (locations.length === item.locations.length) {
      next[id] = item;
      continue;
    }
    if (locations.length === 0 && !item.mediaBlobKey) continue; // gone for good
    next[id] = { ...item, locations, missing: locations.length === 0 && !item.mediaBlobKey ? true : item.missing };
  }
  return next;
}

/** The sidecar manifest for one root — only items living in that root. */
export function toManifest(
  items: Record<string, LibraryItem>,
  rootId: string,
  now: number,
): LibraryManifest {
  const out: LibraryManifest = { schema: "broll-library", version: 1, updatedAt: now, items: {} };
  for (const item of Object.values(items)) {
    const relPaths = item.locations.filter((l) => l.rootId === rootId).map((l) => l.relPath);
    if (relPaths.length === 0) continue;
    out.items[item.id] = {
      id: item.id,
      hash: item.hash,
      size: item.size,
      relPaths,
      name: item.name,
      description: item.description,
      categories: item.categories,
      tags: item.tags,
      stars: item.stars,
      color: item.color,
      durationSec: item.durationSec,
      width: item.width,
      height: item.height,
      edit: item.edit,
      desc: item.desc,
      uses: item.uses,
      addedAt: item.addedAt,
      updatedAt: item.updatedAt,
    };
  }
  return out;
}

export function parseManifest(text: string): LibraryManifest | null {
  try {
    const parsed = JSON.parse(text) as LibraryManifest;
    if (parsed.schema !== "broll-library" || typeof parsed.items !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

/* --------------------------------- filters --------------------------------- */

/**
 * The search grammar: plain words match text; `@word` matches a CATEGORY;
 * `#word` matches a TAG. "@product #pour golden" = category product AND
 * tag pour AND text "golden".
 */
export function parseQuery(query: string): { text: string; tags: string[]; categories: string[] } {
  const tags: string[] = [];
  const categories: string[] = [];
  const words: string[] = [];
  for (const raw of query.trim().split(/\s+/)) {
    if (!raw) continue;
    if (raw.startsWith("#") && raw.length > 1) tags.push(raw.slice(1).toLowerCase());
    else if (raw.startsWith("@") && raw.length > 1) categories.push(raw.slice(1).toLowerCase());
    else if (raw !== "#" && raw !== "@") words.push(raw);
  }
  return { text: words.join(" ").toLowerCase(), tags, categories };
}

export function applyFilters(items: LibraryItem[], f: LibraryFilters): LibraryItem[] {
  items = items.filter((it) => (f.showOffline ? true : !it.missing));
  if (f.mediaKind !== "all") items = items.filter((it) => (it.mediaKind ?? "video") === f.mediaKind);
  const q = parseQuery(f.query);
  const wantTags = [...f.tags, ...q.tags];
  const wantCats = [...f.categories, ...q.categories];
  const out = items.filter((item) => {
    if (f.rootId && !item.locations.some((l) => l.rootId === f.rootId)) return false;
    if (item.stars < f.minStars) return false;
    if (f.colors.length > 0 && (!item.color || !f.colors.includes(item.color))) return false;
    const lowerTags = item.tags.map((t) => t.toLowerCase());
    const lowerCats = item.categories.map((c) => c.toLowerCase());
    if (wantTags.length > 0 && !wantTags.every((t) => lowerTags.includes(t.toLowerCase()))) return false;
    if (wantCats.length > 0 && !wantCats.every((c) => lowerCats.includes(c.toLowerCase()))) return false;
    if (q.text) {
      const hay = [item.name, item.description, ...item.tags, ...item.categories]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q.text)) return false;
    }
    return true;
  });

  const by: Record<string, (a: LibraryItem, b: LibraryItem) => number> = {
    added: (a, b) => b.addedAt - a.addedAt,
    name: (a, b) => a.name.localeCompare(b.name),
    stars: (a, b) => b.stars - a.stars || b.addedAt - a.addedAt,
    duration: (a, b) => (b.durationSec ?? 0) - (a.durationSec ?? 0),
  };
  return out.sort(by[f.sort]);
}

/** Every tag / category in use, for the filter chip rows. */
export function collectFacets(items: LibraryItem[]): { tags: string[]; categories: string[] } {
  const tags = new Set<string>();
  const categories = new Set<string>();
  for (const item of items) {
    item.tags.forEach((t) => tags.add(t));
    item.categories.forEach((c) => categories.add(c));
  }
  return { tags: [...tags].sort(), categories: [...categories].sort() };
}

/** Compose the absolute path of a location (desktop roots only). */
export function absolutePath(root: LibraryRoot, relPath: string): string {
  const sep = root.path.includes("\\") ? "\\" : "/";
  const rel = sep === "\\" ? relPath.replaceAll("/", "\\") : relPath;
  const base = root.path.endsWith(sep) ? root.path.slice(0, -1) : root.path;
  return `${base}${sep}${rel}`;
}

export function manifestPathFor(root: LibraryRoot): string {
  return absolutePath(root, MANIFEST_NAME);
}

/** Safe cross-platform filename from a display name. */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return cleaned || "clip";
}

/** What "Send to Library" hands the merge for one canvas clip. */
export interface ExternalEntry {
  hash: string;
  size: number;
  name: string;
  relKey: string; // unique key within the canvas root (path or blob key)
  absPath?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  /** the card's #tags / @categories at filing time (2026-10-11: a card tagged BEFORE it was sent arrived bare) */
  tags?: string[];
  categories?: string[];
}

const cleanFacets = (xs: unknown): string[] => (Array.isArray(xs) ? [...new Set(xs.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))] : []);

/** a card's facets as an entry carries them (string arrays only, trimmed, deduped; absent when the card has none) */
export function facetsOfCard(data: { tags?: unknown; categories?: unknown }): { tags?: string[]; categories?: string[] } {
  const tags = cleanFacets(data.tags);
  const categories = cleanFacets(data.categories);
  return { ...(tags.length ? { tags } : {}), ...(categories.length ? { categories } : {}) };
}

/** Upsert a canvas-sent clip — identical bytes anywhere still dedupe. */
export function upsertExternalItem(
  items: Record<string, LibraryItem>,
  rootId: string,
  entry: ExternalEntry,
  now: number,
): { items: Record<string, LibraryItem>; id: string } {
  const id = buildId(entry.hash);
  const next = { ...items };
  const existing = next[id];
  if (existing) {
    const already = existing.locations.some((l) => l.rootId === rootId && l.relPath === entry.relKey);
    next[id] = {
      ...existing,
      locations: already
        ? existing.locations
        : [...existing.locations, { rootId, relPath: entry.relKey, absPath: entry.absPath }],
      durationSec: existing.durationSec ?? entry.durationSec,
      width: existing.width ?? entry.width,
      height: existing.height ?? entry.height,
      // the card's facets join the item's (a union — the item keeps what it had, the card adds its own)
      tags: [...new Set([...existing.tags, ...(entry.tags ?? [])])],
      categories: [...new Set([...existing.categories, ...(entry.categories ?? [])])],
      missing: false,
      updatedAt: now,
    };
  } else {
    next[id] = {
      id,
      hash: entry.hash,
      size: entry.size,
      locations: [{ rootId, relPath: entry.relKey, absPath: entry.absPath }],
      name: entry.name,
      description: "",
      categories: entry.categories ?? [],
      tags: entry.tags ?? [],
      stars: 0,
      color: null,
      durationSec: entry.durationSec,
      width: entry.width,
      height: entry.height,
      addedAt: now,
      updatedAt: now,
      missing: false,
    };
  }
  return { items: next, id };
}
