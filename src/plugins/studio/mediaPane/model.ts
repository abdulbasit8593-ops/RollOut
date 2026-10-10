/**
 * The Media pane's PURE half (2026-09-16, CapCut's layout): the top strip's
 * tabs, each tab's own sidebar, and the search / sort over the pool. Nothing
 * here touches the DOM (tests/studio.mediaPane.test.ts).
 */
import type { PoolEntry } from "../../../kernel/media/pool";

export type MediaTabId = "media" | "audio" | "text" | "stickers" | "effects" | "transitions" | "captions" | "filters" | "adjustment" | "templates" | "ai-avatar";
export const MEDIA_TAB_IDS: MediaTabId[] = ["media", "audio", "text", "stickers", "effects", "transitions", "captions", "filters", "adjustment", "templates", "ai-avatar"];

export interface SideItem {
  id: string;
  label: string;
  /** the one live item today: the pool grid; everything else is an honest placeholder */
  live?: boolean;
}
export interface SideGroup {
  id: string;
  label: string;
  items: SideItem[];
}

/** CapCut's top strip, and each tab's own left sidebar — the same names, so an editor coming from CapCut finds them */
export const MEDIA_TABS: { id: MediaTabId; label: string; sidebar: (SideGroup | SideItem)[] }[] = [
  {
    id: "media",
    label: "Media",
    sidebar: [
      { id: "import", label: "Import", items: [{ id: "media", label: "Media", live: true }, { id: "subprojects", label: "Subprojects", live: true }] },
      { id: "yours", label: "Yours" },
      { id: "generate", label: "Generate" },
      { id: "spaces", label: "Spaces" },
      { id: "library", label: "Library", live: true }, // 2026-10-11: the Library's items (every canvas, every scanned folder) as drag sources
      { id: "dreamina", label: "Dreamina" },
    ],
  },
  { id: "audio", label: "Audio", sidebar: [{ id: "extracted", label: "Extracted", live: true }, { id: "music", label: "Music" }, { id: "sound-effects", label: "Sound effects" }, { id: "yours", label: "Yours" }] },
  { id: "text", label: "Text", sidebar: [{ id: "add", label: "Add text" }, { id: "templates", label: "Text templates" }, { id: "auto-captions", label: "Auto captions" }] },
  { id: "stickers", label: "Stickers", sidebar: [{ id: "stickers", label: "Stickers" }, { id: "emoji", label: "Emoji" }] },
  { id: "effects", label: "Effects", sidebar: [{ id: "video", label: "Video effects" }, { id: "body", label: "Body effects" }] },
  { id: "transitions", label: "Transitions", sidebar: [{ id: "all", label: "Transitions" }] },
  { id: "captions", label: "Captions", sidebar: [{ id: "auto", label: "Auto captions" }, { id: "manual", label: "Manual captions" }] },
  { id: "filters", label: "Filters", sidebar: [{ id: "all", label: "Filters" }] },
  { id: "adjustment", label: "Adjustment", sidebar: [{ id: "adjust", label: "Adjustment" }, { id: "lut", label: "LUT" }] },
  { id: "templates", label: "Templates", sidebar: [{ id: "all", label: "Templates" }] },
  { id: "ai-avatar", label: "AI avatar", sidebar: [{ id: "avatars", label: "Avatars" }, { id: "voices", label: "Voices" }] },
];

export const isGroup = (x: SideGroup | SideItem): x is SideGroup => "items" in x;

/** every sidebar item of a tab, flat (groups expanded) */
export function sideItemsOf(tab: MediaTabId): SideItem[] {
  const t = MEDIA_TABS.find((x) => x.id === tab);
  return t ? t.sidebar.flatMap((x) => (isGroup(x) ? x.items : [x])) : [];
}

/** the item a tab opens on: its live one, else its first */
export function defaultSideOf(tab: MediaTabId): string {
  const items = sideItemsOf(tab);
  return (items.find((i) => i.live) ?? items[0])?.id ?? "";
}

export type MediaSort = "added" | "name" | "duration";
export const MEDIA_SORTS: MediaSort[] = ["added", "name", "duration"];
export type MediaViewMode = "grid" | "list";

export interface MediaViewState {
  tab: MediaTabId;
  /** the chosen sidebar item per tab */
  side: Partial<Record<MediaTabId, string>>;
  query: string;
  sort: MediaSort;
  dir: "asc" | "desc";
  layout: MediaViewMode;
}

export const DEFAULT_MEDIA_VIEW: MediaViewState = { tab: "media", side: { media: "media" }, query: "", sort: "added", dir: "asc", layout: "grid" };

/** what the search box matches against: the name, the tags and categories, the node type, the length */
export function haystackOf(e: PoolEntry): string {
  const m = e.meta as { tags?: string[]; categories?: string[]; durationSec?: number };
  const bits = [e.name, e.nodeType, ...(m.tags ?? []).map((t) => `#${t}`), ...(m.categories ?? []).map((c) => `@${c}`)];
  if (typeof m.durationSec === "number") bits.push(`${Math.round(m.durationSec)}s`);
  return bits.join(" ").toLowerCase();
}

/** the pool as the pane shows it: every query word must match; then the sort */
export function filterPool(pool: PoolEntry[], view: Pick<MediaViewState, "query" | "sort" | "dir">): PoolEntry[] {
  const words = (view.query ?? "").toLowerCase().split(/\s+/).filter(Boolean); // a defensive read: a missing query never crashes the pane
  const hits = words.length ? pool.filter((e) => {
    const hay = haystackOf(e);
    return words.every((w) => hay.includes(w));
  }) : [...pool];
  const dir = view.dir === "desc" ? -1 : 1;
  if (view.sort === "name") hits.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) * dir);
  else if (view.sort === "duration") hits.sort((a, b) => ((a.meta.durationSec ?? 0) - (b.meta.durationSec ?? 0)) * dir);
  else if (dir === -1) hits.reverse();
  return hits;
}
