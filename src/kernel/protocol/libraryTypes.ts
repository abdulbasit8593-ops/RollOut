/**
 * The library data model. Design notes (docs/LIBRARY_FORMAT.md has the full
 * story) — the shape borrows proven ideas from mature file-organizing tools:
 *
 *   content-addressed IDs   an item's id derives from its BYTES (git/IPFS
 *                           style), so it survives renames, moves, cloud
 *                           round-trips and re-downloads — and two identical
 *                           files anywhere resolve to ONE library item
 *   catalog, don't move     files stay exactly where they are (Lightroom's
 *                           model); the library only references locations
 *   sidecar manifests       each root carries `.broll-library.json`
 *                           (TagSpaces/XMP style), so pointing ANY machine or
 *                           program at the folder recovers all metadata
 */

import { z } from "zod";

/** Where a clip came from (FR-LIB-03). */
export const CLIP_SOURCES = ["client", "ours", "stock", "ai"] as const;
export const ClipFieldsSchema = z.object({
  shows: z.string().describe("what the clip shows, in one plain sentence"),
  who: z.string().default("").describe("who is in it, or empty"),
  product: z.string().default("").describe("the product on show, or empty"),
  action: z.string().default("").describe("what happens"),
  place: z.string().default("").describe("where it is"),
  quality: z.number().int().min(1).max(5).describe("how good the clip is, 1 (poor) to 5 (excellent)"),
  goodFor: z.array(z.string()).default([]).describe("what it suits, for example a hook or a close"),
  warnings: z.array(z.string()).default([]).describe("what to watch for, for example a logo, a face or shaky footage"),
});
export type ClipFields = z.infer<typeof ClipFieldsSchema>;
export const ClipPartSchema = ClipFieldsSchema.extend({ inSec: z.number().min(0).describe("where the part starts, seconds"), outSec: z.number().min(0).describe("where the part ends, seconds") });
export const ClipDescriptionSchema = ClipFieldsSchema.extend({
  source: z.enum(CLIP_SOURCES).optional().describe("client, ours, stock or ai"),
  brand: z.string().optional().describe("the brand the clip belongs to"),
  productVersion: z.string().optional(),
  doNotUse: z.string().optional().describe("why the clip must not be used, when it must not"),
  parts: z.array(ClipPartSchema).default([]).describe("a long clip described in parts"),
  describedBy: z.enum(["agent", "person", "plan"]).describe("who wrote this description"),
  describedAt: z.number().describe("when, ms since 1970"),
});
export type ClipDescription = z.infer<typeof ClipDescriptionSchema>;
/** One use of a clip in a plan's slot (FR-LIB-04). */
export const ClipUseSchema = z.object({ planId: z.string(), slotId: z.string(), brand: z.string().optional(), at: z.number() });
export type ClipUse = z.infer<typeof ClipUseSchema>;

export type LibraryColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink";

export const LIBRARY_COLORS: LibraryColor[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
];

/** A folder the user pointed the library at — or a virtual canvas source. */
export interface LibraryRoot {
  id: string;
  /** "fs" (default) scans a disk folder; "canvas" holds clips sent over
      from a B-Roll Canvas tab (no scanning, no sidecar manifest) */
  kind?: "fs" | "canvas";
  /** canvas roots belong to one project; fs roots are global */
  projectId?: string;
  /** absolute path on desktop; `canvas://<id>` for canvas roots */
  path: string;
  name: string;
  addedAt: number;
  lastScanAt?: number;
  /** browser-demo roots can't persist across sessions */
  ephemeral?: boolean;
}

/** One place a clip's bytes live (the same clip may live in several). */
export interface LibraryLocation {
  rootId: string;
  /** ALWAYS forward-slash relative path — portable across OSes */
  relPath: string;
  /** canvas-sent disk files carry their absolute path directly */
  absPath?: string;
}

export type Stars = 0 | 1 | 2 | 3 | 4 | 5;

/** Non-destructive edit: which slice of the clip to use, and how fast. */
export interface ClipEdit {
  inSec: number;
  outSec: number;
  speed: number; // 1 = normal
}

/** One b-roll clip — identified by its content, not its path. */
export interface LibraryItem {
  /** br_ + first 16 hex chars of the content hash */
  id: string;
  hash: string;
  size: number;
  locations: LibraryLocation[];
  name: string;
  description: string;
  categories: string[];
  tags: string[];
  stars: Stars;
  color: LibraryColor | null;
  durationSec?: number;
  /** video (default), image or audio (2026-09-17) — one library holds all three */
  mediaKind?: "video" | "image" | "audio";
  /** provenance for generated media: how this thing came to exist */
  origin?: { prompt?: string; projectId?: string; projectName?: string; model?: string; createdAt?: number };
  width?: number;
  height?: number;
  posterKey?: string;
  /** canvas-generated clips: the webm bytes live in the blob store */
  mediaBlobKey?: string;
  /** trim + speed (undefined = use the whole clip as-is) */
  edit?: ClipEdit;
  addedAt: number;
  updatedAt: number;
  /** the fixed-field description (FR-LIB-03): it belongs to the FILE, so it follows `hash` */
  desc?: ClipDescription;
  /** every use of this file in a plan's slot (FR-LIB-04) */
  uses?: ClipUse[];
  /** true when no known location currently has the file (metadata is kept) */
  missing?: boolean;
  /** transient: a poster/metadata probe is queued or done this session */
  probeQueued?: boolean;
}

/** The sidecar manifest written into each root as `.broll-library.json`. */
export interface LibraryManifest {
  schema: "broll-library";
  version: 1;
  updatedAt: number;
  items: Record<
    string,
    {
      id: string;
      hash: string;
      size: number;
      relPaths: string[];
      name: string;
      description: string;
      categories: string[];
      tags: string[];
      stars: Stars;
      color: LibraryColor | null;
      durationSec?: number;
      width?: number;
      height?: number;
      edit?: ClipEdit;
      desc?: ClipDescription;
      uses?: ClipUse[];
      addedAt: number;
      updatedAt: number;
    }
  >;
}

export const MANIFEST_NAME = ".broll-library.json";

export type LibrarySort = "added" | "name" | "stars" | "duration";

export interface LibraryFilters {
  query: string;
  /** all | video | image | audio */
  mediaKind: "all" | "video" | "image" | "audio";
  /** offline (missing-file) items are hidden unless this is on */
  showOffline: boolean;
  rootId: string | null; // null = all directories
  tags: string[];
  categories: string[];
  minStars: Stars;
  colors: LibraryColor[];
  sort: LibrarySort;
}

export const EMPTY_FILTERS: LibraryFilters = {
  query: "",
  mediaKind: "all",
  showOffline: false,
  rootId: null,
  tags: [],
  categories: [],
  minStars: 0,
  colors: [],
  sort: "added",
};

/** How a host embeds the Library screen (FP1-6: the seam's contract — the Documents picker, the canvas dock panel). */
export interface LibraryEmbed {
  mode: "docs" | "canvas";
  onPick?: (item: LibraryItem) => void;
  onDouble?: (item: LibraryItem) => void;
  menuExtras?: (item: LibraryItem) => { label: string; run: () => void }[];
}
