/**
 * The Library seam (FP1-6). The Library is a PLUGIN now (`src/plugins/library/`)
 * and core may not import it — yet three core places need it: Documents
 * builds B-Roll canvases from library items and embeds the Library picker,
 * the Inspector mirrors a rename into a node's Library twin, the legacy
 * fullscreen viewer takes a screenshot of a library clip. So core owns THIS
 * interface with an EMPTY default (a real, empty zustand store, so hooks
 * always have something to subscribe to), and the plugin's activation fills
 * it — `setLibraryAccess(impl)` — and deactivation clears it. Nothing here
 * knows the plugin's file names; `tests/library.plugin.test.ts` greps that
 * core never does either.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import type { LibraryEmbed, LibraryItem, LibraryRoot } from "../kernel/protocol/libraryTypes";
import type { MediaHandle } from "../kernel/protocol/media";

/** the slice of the Library store core reads (structural — the plugin's store satisfies it) */
export interface LibraryStoreView {
  items: Record<string, LibraryItem>;
  roots: LibraryRoot[];
  /** lazy init (idempotent) — call before reading items outside React */
  init: () => Promise<void>;
  updateItem: (id: string, patch: Partial<LibraryItem>) => void;
  purgeCanvasRoot: (canvasId: string) => void;
  retargetCanvasRoot: (oldCanvasId: string, newCanvasId: string, newName: string) => void;
  pruneCanvasRoots: (liveCanvasIds: string[], projectId: string | null) => void;
  purgeProjectRoots?: (projectId: string) => Promise<void>;
}

/** Roots visible for a project: all disk folders plus canvas roots that explicitly belong to that project (never other projects or unstamped legacy canvas roots). */
export function visibleLibraryRoots(roots: readonly LibraryRoot[], activeProjectId: string | null): LibraryRoot[] {
  return roots.filter((r) => r.kind !== "canvas" || (activeProjectId !== null && r.projectId === activeProjectId));
}

/** Items visible for a project: only items with at least one location in a visible root (never orphaned `locations: []` ghosts or items exclusive to another project's canvas). */
export function visibleLibraryItems(
  items: Record<string, LibraryItem> | readonly LibraryItem[],
  roots: readonly LibraryRoot[],
  activeProjectId: string | null,
): LibraryItem[] {
  const liveIds = new Set(visibleLibraryRoots(roots, activeProjectId).map((r) => r.id));
  if (liveIds.size === 0) return [];
  const list: readonly LibraryItem[] = Array.isArray(items) ? items : Object.values(items);
  return list.filter((it) => it.locations.some((l) => liveIds.has(l.rootId)));
}

export interface LibraryAccess {
  /** false while the plugin is off — the UI hides Library doors */
  present: boolean;
  /** the bound store hook (always callable) */
  store: UseBoundStore<StoreApi<LibraryStoreView>>;
  /** an item's playable source (the plugin's lazy blob resolution); null when absent */
  useItemSrc: (item: LibraryItem | undefined, roots: LibraryRoot[]) => string | null;
  /** the Library screen in embed mode (the Documents picker) */
  EmbedView: ComponentType<{ embed: LibraryEmbed }> | null;
  /** the current frame of a clip into the Library (+ beside its node) */
  takeScreenshot: (item: LibraryItem | null, video: HTMLVideoElement | null) => Promise<void>;
  /** an item's bytes as a MediaHandle (the blob store, else its first disk location); null when nowhere — the Studio's `library:<id>` clips read it */
  itemHandle: (item: LibraryItem) => MediaHandle | null;
}

const emptyStore = create<LibraryStoreView>(() => ({
  items: {},
  roots: [],
  init: async () => {},
  updateItem: () => {},
  purgeCanvasRoot: () => {},
  retargetCanvasRoot: () => {},
  pruneCanvasRoots: () => {},
  purgeProjectRoots: async () => {},
}));

const EMPTY: LibraryAccess = {
  present: false,
  store: emptyStore,
  useItemSrc: () => null,
  EmbedView: null,
  takeScreenshot: async () => {},
  itemHandle: () => null,
};

let current: LibraryAccess = EMPTY;
let version = 0;
const listeners = new Set<() => void>();

export function libraryAccess(): LibraryAccess {
  return current;
}

/** the plugin's activation fills the seam; null (deactivation) restores the empty default */
export function setLibraryAccess(impl: Omit<LibraryAccess, "present"> | null): void {
  current = impl ? { ...impl, present: true } : EMPTY;
  version++;
  for (const l of [...listeners]) l();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
const snapshot = () => version;

/** React: the current seam, re-rendering when the plugin comes or goes */
export function useLibraryAccess(): LibraryAccess {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  return current;
}
