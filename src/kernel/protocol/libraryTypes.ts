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
