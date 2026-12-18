/**
 * The library's state + orchestration. Components render from here and call
 * in; the pure logic lives in libraryCore.ts, the IO in libraryFs.ts.
 *
 * Scan flow (Add directory / Rescan):
 *   pick root → walk + fingerprint (progress ticks) → read the root's
 *   sidecar manifest → mergeScan (dedupe by content id, adopt manifest
 *   metadata) → persist → write the manifest back → queue poster probes.
 */
import { create } from "zustand";
import type { PluginContext } from "../../kernel/plugins/context";
import { IngestQueue } from "../../media/ingestQueue";
import { POSTER_MAX, probeAndPoster } from "../../media/probe";
import { getStorage } from "../../storage/storage";
import { getPosterUrl, primePosterUrl } from "../../media/posterUrls";
import { storePicture } from "../../media/pictures";
import { isTauri } from "../../platform/platform";
import {
  applyFilters,
  collectFacets,
  dropRoot,
  mergeScan,
  toManifest,
  upsertExternalItem,
  visibleLibraryItems,
  visibleLibraryRoots,
  type ExternalEntry,
} from "./libraryCore";
import { newId } from "../../utils/ids";
import { log } from "../terminal/store";
import { attachCancel, createRun, progress as runProgress, safeTransition, setUnresponsive } from "../../kernel/runs/runRegistry";
import { eventHub } from "../../kernel/events/hub";
import { useProjects } from "../../projects/projectsStore";
import { settingsService } from "../../state/settingsWiring";
import { getWorkerClient } from "../../worker/wiring";
import {
  downloadJson,
  itemSrc,
  pickLibraryRoot,
  readRootManifest,
  scanRoot,
  writeRootManifest,
} from "./libraryFs";
import { exportItems, pickExportFolder, type ExportProgress } from "./exporter";
import { deleteItems as dbDeleteItems, deleteRoot as dbDeleteRoot, loadLibrary, saveItems, saveRoot } from "./libraryStorage";
import {
  EMPTY_FILTERS,
  type LibraryFilters,
  type LibraryItem,
  type LibraryRoot,
} from "./types";

interface LibraryState {
  ready: boolean;
  roots: LibraryRoot[];
  items: Record<string, LibraryItem>;
  filters: LibraryFilters;
  selectedId: string | null;
  /** the item open in the player/editor panel (double-click) */
  editingId: string | null;
  hoveredId: string | null;
  exporting: ExportProgress | null;
  /** rootId → progress text while a scan runs */
  scanning: Record<string, string>;
  probing: number;
  /** per-root scan progress: found so far / finished flag */
  scanProgress: Record<string, { found: number; done: boolean }>;
  /** the export bucket — right-click clips to add them; only these export */
  bucketIds: string[];

  init: () => Promise<void>;
  /** probe items that lack a poster/size — called when the Library tab mounts (never at boot) */
  probeMissing: () => void;
  /** FP2-0: forget an item's poster and probe it again (a stuck card's retry) */
  reprobe: (id: string) => void;
  /** FP2-0: the poster key resolves to nothing — the blob is gone; make it again */
  posterMissing: (id: string) => void;
  /** FP2-0: forget every video poster and probe them all again (Settings → Library hygiene); returns the count */
  regenerateThumbnails: () => number;
  /** FP2-0: an embed (the canvas panel, the Documents picker) set the filters last — the tab resets them on mount */
  embedOwnsFilters: boolean;
  addDirectory: () => Promise<void>;
  rescanRoot: (rootId: string) => Promise<void>;
  removeRoot: (rootId: string) => Promise<void>;
  updateItem: (id: string, patch: Partial<LibraryItem>) => void;
  setFilters: (patch: Partial<LibraryFilters>) => void;
  clearFilters: () => void;
  select: (id: string | null) => void;
  openEditor: (id: string | null) => void;
  purgeOffline: () => void;
  /** canvas lifecycle: purge a deleted canvas's root+exclusive items,
      retarget a safely-deleted canvas's root onto the surviving canvas,
      prune roots whose canvas no longer exists */
  purgeCanvasRoot: (canvasId: string) => void;
  retargetCanvasRoot: (oldCanvasId: string, newCanvasId: string, newName: string) => void;
  pruneCanvasRoots: (liveCanvasIds: string[], projectId: string | null) => void;
  purgeProjectRoots: (projectId: string) => Promise<void>;
  migrateGalleryData: () => Promise<void>;
  resetLibrary: () => void;
  seedFake: (n: number) => void;
  setHovered: (id: string | null) => void;
  exportManifests: () => Promise<void>;
  exportBrolls: () => Promise<void>;
  toggleBucket: (id: string) => void;
  /** clips sent over from a canvas tab land under a "Canvas · name" root. Pass KEYS (`mediaBlobKey`/`posterKey`) when the
   *  bytes are already in the blob store — the item points at them, nothing is copied (Phase 5, G8); blobs are the
   *  session-only fallback and get copied under `libmedia:`/`libposter:`. */
  ingestExternal: (
    entry: ExternalEntry & { mediaBlob?: Blob; posterBlob?: Blob; mediaBlobKey?: string; posterKey?: string },
    ctx: { canvasId: string; canvasName: string },
  ) => Promise<string>;
}

const probeQueue = new IngestQueue(2);
const manifestTimers = new Map<string, ReturnType<typeof setTimeout>>();

let initOnce: Promise<void> | null = null;
/** Tests only: forget the memoized load so initApp can be exercised again. */
export function _resetInitForTests(): void {
  initOnce = null;
} // one in-flight init, whoever asks first (StrictMode, bridges, boot) — Phase 5, G9
/** FP1-6: the plugin's context, handed over by activate() (null while the plugin is off) — the SDK's media hook, its log */
let libraryCtx: PluginContext | null = null;
export function configureLibrary(ctx: PluginContext | null): void {
  libraryCtx = ctx;
}
export function getLibraryCtx(): PluginContext | null {
  return libraryCtx;
}

/** an item made ready for its probe again (Retry, a lost picture, Regenerate thumbnails): an image is probed only while it
 *  has no size, so its size goes too - else a lost image picture would never be made again (media S10 verify) */
function freshForProbe(it: LibraryItem): LibraryItem {
  return (it.mediaKind ?? "video") === "image" ? { ...it, posterKey: undefined, width: undefined, height: undefined, probeQueued: false } : { ...it, posterKey: undefined, probeQueued: false };
}

export const useLibrary = create<LibraryState>((set, get) => {
  /* ------------------------------ internals ------------------------------ */

  const persistItems = (ids?: string[]) => {
    const all = Object.values(get().items);
    void saveItems(ids ? all.filter((it) => ids.includes(it.id)) : all);
  };

  /** Debounced sidecar write for every root an item touches (desktop). */
  const scheduleManifest = (rootIds: Iterable<string>) => {
    if (!isTauri) return;
    for (const rootId of rootIds) {
      clearTimeout(manifestTimers.get(rootId));
      manifestTimers.set(
        rootId,
        setTimeout(() => {
          const root = get().roots.find((r) => r.id === rootId);
          if (!root || root.kind === "canvas") return;
          void writeRootManifest(root, toManifest(get().items, rootId, Date.now()));
        }, 1500),
      );
    }
  };

  /** Fill duration / dimensions / poster for items that lack them. */
  const queueProbes = () => {
    const { items, roots } = get();
    for (const item of Object.values(items)) {
      if (item.missing || item.posterKey || item.probeQueued) continue;
      if (item.mediaKind === "audio") {
        // 2026-09-17: a sound file has no poster — only its length
        if (item.durationSec) continue;
        const asrc = itemSrc(item, roots);
        if (!asrc && !item.mediaBlobKey) continue;
        set((s2) => ({ items: { ...s2.items, [item.id]: { ...s2.items[item.id], probeQueued: true } } }));
        probeQueue.enqueue({
          run: async () => {
            const src = asrc ?? (item.mediaBlobKey ? await getPosterUrl(item.mediaBlobKey) : null);
            if (!src) return;
            await new Promise<void>((resolve) => {
              const a = document.createElement("audio");
              a.preload = "metadata";
              a.onloadedmetadata = () => {
                if (Number.isFinite(a.duration) && a.duration > 0) get().updateItem(item.id, { durationSec: Math.round(a.duration * 1000) / 1000 });
                resolve();
              };
              a.onerror = () => resolve();
              a.src = src;
            });
          },
        });
        continue;
      }
      if ((item.mediaKind ?? "video") === "image") {
        if (item.width) continue;
        const cold = itemSrc(item, roots);
        if (!cold && !item.mediaBlobKey) continue;
        set((s2) => ({ items: { ...s2.items, [item.id]: { ...s2.items[item.id], probeQueued: true } } }));
        probeQueue.enqueue({
          run: async () => {
            try {
              const isrc = cold ?? (item.mediaBlobKey ? await getPosterUrl(item.mediaBlobKey) : null); // blob-backed: resolve lazily (no boot warm-up)
              if (!isrc) return;
              // the card media standard: the image is decoded here anyway — keep its 1280 picture + 480 thumbnail, so the grid
              // shows the thumbnail tier instead of decoding the whole file per tile
              const result = await probeAndPoster(isrc, "image");
              const posterKey = `libposter:${item.id}`;
              await storePicture({ sourceKey: posterKey, bytes: result.poster, thumb: result.thumb, replace: true });
              get().updateItem(item.id, { posterKey, width: result.width, height: result.height });
            } catch (err) {
              log("library", `no picture for "${item.name}": ${err instanceof Error ? err.message : String(err)}`);
            } finally {
              set((s) => (s.items[item.id] ? { items: { ...s.items, [item.id]: { ...s.items[item.id], probeQueued: false } } } : {}));
            }
          },
        });
        continue;
      }
      const coldSrc = itemSrc(item, roots);
      if (!coldSrc && !item.mediaBlobKey) continue;
      set((s) => ({
        probing: s.probing + 1,
        items: { ...s.items, [item.id]: { ...s.items[item.id], probeQueued: true } },
      }));
      probeQueue.enqueue({
        run: async () => {
          try {
            const src = coldSrc ?? (item.mediaBlobKey ? await getPosterUrl(item.mediaBlobKey) : null);
            if (!src) return;
            const result = await probeAndPoster(src, "video");
            const posterKey = `libposter:${item.id}`;
            // a re-probe (Retry, a lost poster, Regenerate thumbnails) REPLACES the key's bytes: re-prime + remake the thumbnail
            await storePicture({ sourceKey: posterKey, bytes: result.poster, thumb: result.thumb, replace: true });
            get().updateItem(item.id, {
              posterKey,
              durationSec: result.durationSec,
              width: result.width,
              height: result.height,
            });
          } catch (err) {
            // FP2-0: a failed probe used to vanish into the console and pin the card on a spinner for the session
            log("library", `no preview for "${item.name}": ${err instanceof Error ? err.message : String(err)}`);
            set((s) => (s.items[item.id] ? { items: { ...s.items, [item.id]: { ...s.items[item.id], probeQueued: false } } } : {})); // the card offers a retry
          } finally {
            set((s) => ({ probing: Math.max(0, s.probing - 1) }));
          }
        },
      });
    }
  };

  const runScan = async (root: LibraryRoot) => {
    set((s) => ({ scanning: { ...s.scanning, [root.id]: "scanning…" } }));
    // Phase 11: a scan is a VISIBLE, cancellable kernel run for the first time
    const run = createRun({ kind: "library.scan", label: `scan ${root.name}`, projectId: useProjects.getState().activeId ?? undefined });
    let cancelled = false;
    attachCancel(run.runId, () => {
      cancelled = true;
    });
    safeTransition(run.runId, "running");
    // worker hashing behind the kernel.workerHash flag; the webview path is the
    // fallback either way (I1) — the digests are byte-identical (the fixtures)
    const client = getWorkerClient();
    const useWorker = isTauri && settingsService.get<boolean>("kernel", "workerHash") !== false && client?.available() === true;
    let fallbackWarned = false;
    // While this run rides the worker, the supervisor's heartbeat verdict is
    // OUR verdict: `unresponsive` is a stored flag on the run (never a status),
    // cleared the moment beats resume — or when the worker is replaced/lost
    // (the per-file fallback takes over then).
    const offWorkerStatus = useWorker
      ? eventHub.on("worker.statusChanged", (e) => {
          const p = e.payload as { state?: string };
          setUnresponsive(run.runId, p.state === "unresponsive");
        })
      : null;
    try {
      const entries = await scanRoot(
        root,
        (p) => {
          set((s) => ({
            scanning: { ...s.scanning, [root.id]: `${p.hashed}/${p.found} fingerprinted` },
          }));
          runProgress(run.runId, p.found > 0 ? (p.hashed / p.found) * 100 : undefined, `${p.hashed}/${p.found} fingerprinted${useWorker && !fallbackWarned ? " (worker)" : ""}`);
        },
        {
          hashPath: useWorker && client ? (abs, size) => client.hashFile(abs, size) : undefined,
          cancelled: () => cancelled,
          onHashFallback: (e) => {
            if (fallbackWarned) return;
            fallbackWarned = true;
            log("library", `worker hashing dropped out mid-scan — the app hashes the rest itself (${e instanceof Error ? e.message : String(e)})`);
          },
        },
      );
      const manifest = await readRootManifest(root);
      const merged = mergeScan(get().items, root.id, entries, manifest, Date.now());
      const updatedRoot = { ...root, lastScanAt: Date.now() };
      set((s) => ({
        items: merged,
        roots: s.roots.map((r) => (r.id === root.id ? updatedRoot : r)),
      }));
      persistItems();
      void saveRoot(updatedRoot);
      if (isTauri) void writeRootManifest(updatedRoot, toManifest(merged, root.id, Date.now()));
      queueProbes();
      safeTransition(run.runId, "done");
    } catch (e) {
      if (cancelled || (e as { code?: string } | null)?.code === "SCAN_CANCELLED") {
        safeTransition(run.runId, "cancelled"); // partial results are DISCARDED — honest
      } else {
        // the failed run + the Terminal line ARE the report — every caller is
        // fire-and-forget, so a rethrow would only be an unhandled rejection
        safeTransition(run.runId, "failed", e);
      }
    } finally {
      offWorkerStatus?.();
      set((s) => {
        const scanning = { ...s.scanning };
        delete scanning[root.id];
        return { scanning };
      });
    }
  };

  /* -------------------------------- public -------------------------------- */

  return {
    ready: false,
    roots: [],
    items: {},
    filters: EMPTY_FILTERS,
    selectedId: null,
    editingId: null,
    hoveredId: null,
    exporting: null,
    scanning: {},
    probing: 0,
    scanProgress: {},
    bucketIds: [],
    embedOwnsFilters: false,

    init: () =>
      initOnce ??
      (initOnce = (async () => {
      if (get().ready) return;
      const { items, roots } = await loadLibrary();
      const map: Record<string, LibraryItem> = {};
      for (const it of items) map[it.id] = { ...it, probeQueued: false };
      // Browser-demo roots can't survive a reload; also strip locations pointing to vanished roots and purge orphaned items left behind in IndexedDB.
      const live = roots.filter((r) => !r.ephemeral);
      const liveRootIds = new Set(live.map((r) => r.id));
      for (const dead of roots.filter((r) => r.ephemeral)) {
        void dbDeleteRoot(dead.id);
      }
      let cleaned: Record<string, LibraryItem> = {};
      const orphanIds: string[] = [];
      for (const [id, it] of Object.entries(map)) {
        const locs = it.locations.filter((l) => liveRootIds.has(l.rootId));
        if (locs.length === 0) {
          orphanIds.push(id);
          continue;
        }
        cleaned[id] = locs.length === it.locations.length ? it : { ...it, locations: locs };
      }
      for (const dead of roots.filter((r) => r.ephemeral)) {
        cleaned = dropRoot(cleaned, dead.id);
      }
      set({ ready: true, roots: live, items: cleaned });
      if (orphanIds.length > 0) void dbDeleteItems(orphanIds);
      // no eager warm-up and NO probing at boot: blob-backed clips resolve lazily through the URL cache (useItemSrc),
      // and missing posters are probed when the Library tab mounts (`probeMissing`) — boot reads zero media (G9)
      await get().migrateGalleryData();
      })().catch((e: unknown) => {
        initOnce = null; // a failed load is retryable (review M3)
        throw e;
      })),

    probeMissing: () => queueProbes(),

    // FP2-0: the three doors out of a stuck card — a retry, a poster whose blob is gone, and the hygiene card's "make every thumbnail again"
    reprobe: (id) => {
      if (!get().items[id]) return;
      set((s) => ({ items: { ...s.items, [id]: freshForProbe(s.items[id]) } }));
      queueProbes();
    },
    posterMissing: (id) => {
      const it = get().items[id];
      if (!it?.posterKey) return;
      log("library", `the poster of "${it.name}" is gone from the blob store — making it again`);
      get().reprobe(id);
    },
    regenerateThumbnails: () => {
      const ids = new Set(
        Object.values(get().items)
          .filter((i) => !i.missing && (i.mediaKind ?? "video") !== "audio")
          .map((i) => i.id),
      );
      set((s) => ({ items: Object.fromEntries(Object.entries(s.items).map(([k, it]) => [k, ids.has(k) ? freshForProbe(it) : it])) }));
      queueProbes();
      log("library", `making ${ids.size} thumbnail(s) again at ${POSTER_MAX} px`);
      return ids.size;
    },

    migrateGalleryData: async () => {
      if (typeof localStorage === "undefined") return; // Node (tests, commands dispatched headless): nothing to migrate
      try {
        // FP2-0: a blocked localStorage used to throw here, OUTSIDE the try — after the items were on screen and before any poster was probed
        if (localStorage.getItem("bcv:galleryMigrated")) return;
        localStorage.setItem("bcv:galleryMigrated", "1");
        const dbs = (await indexedDB.databases?.()) ?? [];
        if (!dbs.some((d) => d.name === "broll-gallery")) return;
        const { openDB } = await import("idb");
        const gdb = await openDB("broll-gallery", 1);
        const groots = (await gdb.getAll("roots")) as { id: string; path: string; name: string }[];
        const gitems = (await gdb.getAll("items")) as {
          id: string;
          name: string;
          source: { kind: string; projectId?: string; projectName?: string; blobKey?: string; posterKey?: string };
          liked?: boolean;
          tags: string[];
          category?: string;
          width?: number;
          height?: number;
        }[];
        // folders become library directories (rescanned as image sources)
        for (const gr of groots) {
          if (get().roots.some((r) => r.path === gr.path)) continue;
          const root = { id: newId("root"), kind: "fs", path: gr.path, name: gr.name, addedAt: Date.now() } as import("./types").LibraryRoot;
          set((st) => ({ roots: [...st.roots, root] }));
          void saveRoot(root as never);
          void runScan(root as never);
        }
        // published images become app-owned library items
        const now = Date.now();
        const items = { ...get().items };
        let n = 0;
        for (const gi of gitems) {
          if (gi.source.kind !== "published") continue;
          const blob = gi.source.blobKey ?? gi.source.posterKey;
          if (!blob) continue;
          if (Object.values(items).some((it) => it.mediaBlobKey === blob)) continue;
          const id = newId("item");
          items[id] = {
            id,
            hash: `pub:${blob}`,
            size: 0,
            locations: [],
            mediaBlobKey: blob,
            posterKey: gi.source.posterKey,
            name: gi.name,
            description: "",
            categories: [gi.category ?? `From: ${gi.source.projectName ?? "project"}`],
            tags: gi.tags ?? [],
            stars: gi.liked ? 3 : 0,
            color: null,
            width: gi.width,
            height: gi.height,
            mediaKind: "image",
            origin: { projectId: gi.source.projectId, projectName: gi.source.projectName },
            addedAt: now,
            updatedAt: now,
          } as never;
          n++;
        }
        if (n > 0) {
          set({ items });
          persistItems();
        }
        gdb.close();
        indexedDB.deleteDatabase("broll-gallery");
        log("library", `migrated gallery: ${groots.length} folder(s), ${n} published image(s)`);
      } catch (err) {
        log("library", `gallery migration skipped: ${String(err)}`);
      }
    },

    addDirectory: async () => {
      const root = await pickLibraryRoot();
      if (!root) return;
      if (get().roots.some((r) => r.path === root.path && !root.ephemeral)) return;
      set((s) => ({ roots: [...s.roots, root] }));
      void saveRoot(root);
      await runScan(root);
    },

    rescanRoot: async (rootId) => {
      const root = get().roots.find((r) => r.id === rootId);
      if (root && root.kind !== "canvas") await runScan(root);
    },

    removeRoot: async (rootId) => {
      const prev = get().items;
      const nextRoots = get().roots.filter((r) => r.id !== rootId);
      const nextItems: Record<string, LibraryItem> = {};
      const removedIds: string[] = [];
      for (const [id, it] of Object.entries(prev)) {
        const locations = it.locations.filter((l) => l.rootId !== rootId);
        if (locations.length === it.locations.length) {
          nextItems[id] = it;
          continue;
        }
        if (locations.length === 0) {
          removedIds.push(id);
          continue;
        }
        nextItems[id] = { ...it, locations };
      }
      const removed = new Set(removedIds);
      set((s) => ({
        roots: nextRoots,
        items: nextItems,
        filters: s.filters.rootId === rootId ? { ...s.filters, rootId: null } : s.filters,
        selectedId: s.selectedId && removed.has(s.selectedId) ? null : s.selectedId,
        editingId: s.editingId && removed.has(s.editingId) ? null : s.editingId,
        hoveredId: s.hoveredId && removed.has(s.hoveredId) ? null : s.hoveredId,
        bucketIds: removed.size ? s.bucketIds.filter((id) => !removed.has(id)) : s.bucketIds,
      }));
      await dbDeleteRoot(rootId);
      if (removedIds.length > 0) await dbDeleteItems(removedIds);
      persistItems();
    },

    updateItem: (id, patch) => {
      const current = get().items[id];
      if (!current) return;
      const next = { ...current, ...patch, updatedAt: Date.now() };
      set((s) => ({ items: { ...s.items, [id]: next } }));
      void saveItems([next]);
      scheduleManifest(new Set(next.locations.map((l) => l.rootId)));
    },

    setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),
    clearFilters: () => set((s) => ({ filters: { ...EMPTY_FILTERS, rootId: s.filters.rootId, sort: s.filters.sort } })),
    select: (id) => set({ selectedId: id }),
    openEditor: (id) => set({ editingId: id, selectedId: id, hoveredId: null }),

    /** Drop every item whose files are gone (the "file offline" ghosts). */
    purgeCanvasRoot: (canvasId) => {
      const root = get().roots.find((r) => r.kind === "canvas" && r.path === `canvas://${canvasId}`);
      if (!root) return;
      const items = { ...get().items };
      const goners: string[] = [];
      for (const it of Object.values(items)) {
        const locs = it.locations.filter((l) => l.rootId !== root.id);
        if (locs.length === it.locations.length) continue;
        if (locs.length === 0 && !(it as { global?: boolean }).global) {
          delete items[it.id];
          goners.push(it.id);
        } else items[it.id] = { ...it, locations: locs };
      }
      const goneSet = new Set(goners);
      set((s) => ({
        roots: s.roots.filter((r) => r.id !== root.id),
        items,
        filters: s.filters.rootId === root.id ? { ...s.filters, rootId: null } : s.filters,
        selectedId: s.selectedId && goneSet.has(s.selectedId) ? null : s.selectedId,
        editingId: s.editingId && goneSet.has(s.editingId) ? null : s.editingId,
        hoveredId: s.hoveredId && goneSet.has(s.hoveredId) ? null : s.hoveredId,
        bucketIds: goneSet.size ? s.bucketIds.filter((id) => !goneSet.has(id)) : s.bucketIds,
      }));
      void dbDeleteRoot(root.id);
      if (goners.length) void dbDeleteItems(goners);
      persistItems();
      log("library", `purged canvas root ${canvasId}: ${goners.length} item(s)`);
    },
    retargetCanvasRoot: (oldCanvasId, newCanvasId, newName) => {
      const roots = [...get().roots];
      const oldRoot = roots.find((r) => r.kind === "canvas" && r.path === `canvas://${oldCanvasId}`);
      if (!oldRoot) return;
      const target = roots.find((r) => r.kind === "canvas" && r.path === `canvas://${newCanvasId}`);
      if (!target) {
        const moved = { ...oldRoot, path: `canvas://${newCanvasId}`, name: `Canvas · ${newName}` };
        set({ roots: roots.map((r) => (r.id === oldRoot.id ? moved : r)) });
        void saveRoot(moved as never);
        return;
      }
      const items = { ...get().items };
      for (const it of Object.values(items)) {
        if (!it.locations.some((l) => l.rootId === oldRoot.id)) continue;
        items[it.id] = {
          ...it,
          locations: it.locations.map((l) => (l.rootId === oldRoot.id ? { ...l, rootId: target.id } : l)),
        };
      }
      set({ roots: roots.filter((r) => r.id !== oldRoot.id), items });
      void dbDeleteRoot(oldRoot.id);
      persistItems();
    },
    pruneCanvasRoots: (liveCanvasIds, projectId) => {
      const live = new Set(liveCanvasIds.map((id) => `canvas://${id}`));
      for (const r of get().roots) {
        if (r.kind !== "canvas" || live.has(r.path)) continue;
        // only this project's roots — plus legacy unstamped junk
        if (r.projectId && r.projectId !== projectId) continue;
        get().purgeCanvasRoot(r.path.slice("canvas://".length));
      }
    },

    purgeProjectRoots: async (projectId) => {
      const targets = get().roots.filter((r) => r.kind === "canvas" && r.projectId === projectId);
      for (const r of targets) await get().removeRoot(r.id);
    },

    purgeOffline: () => {
      const removedIds: string[] = [];
      const items: Record<string, LibraryItem> = {};
      for (const [id, it] of Object.entries(get().items)) {
        if (it.missing) removedIds.push(id);
        else items[id] = it;
      }
      set({ items });
      if (removedIds.length > 0) void dbDeleteItems(removedIds);
      log("library", `purged ${removedIds.length} offline item(s)`);
    },

    /** Nuke the library: items, roots, progress. A clean slate. */
    resetLibrary: () => {
      const itemIds = Object.keys(get().items);
      const rootIds = get().roots.map((r) => r.id);
      set((s) => ({
        items: {},
        roots: [],
        scanProgress: {},
        selectedId: null,
        editingId: null,
        hoveredId: null,
        bucketIds: [],
        filters: { ...s.filters, rootId: null },
      }));
      if (itemIds.length > 0) void dbDeleteItems(itemIds);
      for (const id of rootIds) void dbDeleteRoot(id);
      log("library", "library reset");
    },

    /** Dev: seed N fake items to prove the grid at scale. */
    seedFake: (n: number) => {
      const items = { ...get().items };
      const aspects: [number, number][] = [[9, 16], [16, 9], [1, 1], [4, 5], [3, 4]];
      for (let i = 0; i < n; i++) {
        const [w, h] = aspects[i % aspects.length];
        const id = `seed_${Date.now()}_${i}`;
        items[id] = {
          id,
          hash: id,
          size: 0,
          locations: [],
          name: `seed clip ${i + 1}`,
          description: "",
          categories: i % 7 === 0 ? ["seeded"] : [],
          tags: [],
          stars: 0,
          color: null,
          width: w * 120,
          height: h * 120,
          mediaKind: i % 3 === 2 ? "image" : "video",
          addedAt: Date.now() - i * 1000,
          updatedAt: Date.now(),
        } as never;
      }
      set({ items });
      log("library", `seeded ${n} fake item(s)`);
    },
    setHovered: (id) => set({ hoveredId: id }),

    exportBrolls: async () => {
      if (get().exporting) return;
      const items = get().bucketIds.map((id) => get().items[id]).filter(Boolean);
      if (items.length === 0) return;
      const dest = await pickExportFolder();
      if (!dest) return;
      set({ exporting: { total: items.length, done: 0, current: "" } });
      try {
        const result = await exportItems(items, get().roots, dest, (p) => set({ exporting: p }));
        console.info("library.export.done", result);
      } finally {
        set({ exporting: null });
      }
    },

    toggleBucket: (id) =>
      set((s) => ({
        bucketIds: s.bucketIds.includes(id) ? s.bucketIds.filter((x) => x !== id) : [...s.bucketIds, id],
      })),

    ingestExternal: async (entry, ctx) => {
      // find-or-create the virtual root for this canvas
      const path = `canvas://${ctx.canvasId}`;
      let root = get().roots.find((r) => r.path === path);
      if (!root) {
        root = {
          id: newId("root"),
          kind: "canvas",
          path,
          name: `Canvas · ${ctx.canvasName}`,
          addedAt: Date.now(),
          projectId: (await import("../../projects/projectsStore")).useProjects.getState().activeId ?? undefined,
        };
        set((s) => ({ roots: [...s.roots, root!] }));
        void saveRoot(root);
      }
      const { items, id } = upsertExternalItem(get().items, root.id, entry, Date.now());
      // point at the bytes that already exist (G8); copy only session-only blobs so the clip outlives its canvas node
      const patch: Partial<LibraryItem> = {};
      if (entry.mediaBlobKey) {
        patch.mediaBlobKey = entry.mediaBlobKey;
      } else if (entry.mediaBlob) {
        const mediaBlobKey = `libmedia:${id}`;
        await getStorage().setPoster(mediaBlobKey, entry.mediaBlob);
        primePosterUrl(mediaBlobKey, entry.mediaBlob, true); // replace revokes the orphaned URL (Phase 5, G2)
        patch.mediaBlobKey = mediaBlobKey;
      }
      if (entry.posterKey) {
        patch.posterKey = entry.posterKey;
      } else if (entry.posterBlob) {
        const posterKey = `libposter:${id}`;
        await storePicture({ sourceKey: posterKey, bytes: entry.posterBlob, replace: true });
        patch.posterKey = posterKey;
      }
      const merged = { ...items, [id]: { ...items[id], ...patch } };
      set({ items: merged });
      void saveItems([merged[id]]);
      return id;
    },

    exportManifests: async () => {
      const { roots, items } = get();
      if (isTauri) {
        for (const root of roots) {
          if (root.kind === "canvas") continue;
          await writeRootManifest(root, toManifest(items, root.id, Date.now()));
        }
      } else {
        downloadJson("broll-library.json", {
          schema: "broll-library",
          version: 1,
          updatedAt: Date.now(),
          roots: roots.map((r) => ({ id: r.id, name: r.name })),
          items,
        });
      }
    },
  };
});

/** Selector helpers used by the components (strictly scoped to live roots and the active project's canvases). */
export function useVisibleItems(): LibraryItem[] {
  const items = useLibrary((s) => s.items);
  const roots = useLibrary((s) => s.roots);
  const activeProject = useProjects((s) => s.activeId);
  return visibleLibraryItems(items, roots, activeProject);
}

export function useFilteredItems(): LibraryItem[] {
  const items = useLibrary((s) => s.items);
  const roots = useLibrary((s) => s.roots);
  const filters = useLibrary((s) => s.filters);
  const activeProject = useProjects((s) => s.activeId);
  const scoped = visibleLibraryItems(items, roots, activeProject);
  const validRoots = new Set(visibleLibraryRoots(roots, activeProject).map((r) => r.id));
  const effective = filters.rootId && !validRoots.has(filters.rootId) ? { ...filters, rootId: null } : filters;
  return applyFilters(scoped, effective);
}

export function useFacets(): { tags: string[]; categories: string[] } {
  const items = useVisibleItems();
  return collectFacets(items);
}
