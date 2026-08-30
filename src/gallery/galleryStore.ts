/**
 * The Gallery: the image-side sibling of the b-roll Library. Items come
 * from three places — scanned image directories, images PUBLISHED from a
 * project's canvas (grouped under "From: {project}"), and, live in the
 * dock, whatever is on the open canvas right now. Global by nature; the
 * project scope filters to published-from-this-project (plus the live
 * canvas in the dock).
 */
import { create } from "zustand";
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../kernel/services/databases";
import { readDir } from "@tauri-apps/plugin-fs";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type { Node } from "@xyflow/react";
import { newId } from "../utils/ids";
import { log } from "../plugins/terminal/store";

export interface GalleryRoot {
  id: string;
  path: string;
  name: string;
}

export interface GalleryItem {
  id: string;
  name: string;
  /** fs = scanned file · published = pushed from a project canvas */
  source:
    | { kind: "fs"; rootId: string; absPath: string }
    | { kind: "published"; projectId: string; projectName: string; blobKey?: string; posterKey?: string };
  liked?: boolean;
  tags: string[];
  category?: string;
  width?: number;
  height?: number;
  addedAt: number;
}

const IMG_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let db: Promise<IDBPDatabase> | null = null;
function getDb() {
  if (!db)
    db = openDB("broll-gallery", 1, {
      upgrade(d) {
        d.createObjectStore("items", { keyPath: "id" });
        d.createObjectStore("roots", { keyPath: "id" });
      },
    });
  return db;
}
registerDbCloser("broll-gallery", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

async function walkImages(dir: string, out: string[]): Promise<void> {
  const entries = await readDir(dir);
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const sep = dir.includes("\\") ? "\\" : "/";
    const abs = `${dir}${dir.endsWith(sep) ? "" : sep}${entry.name}`;
    if (entry.isDirectory) await walkImages(abs, out);
    else if (entry.isFile && IMG_EXT.test(entry.name)) out.push(abs);
  }
}

interface GalleryState {
  ready: boolean;
  items: Record<string, GalleryItem>;
  roots: GalleryRoot[];
  init: () => Promise<void>;
  addRoot: () => Promise<void>;
  rescan: () => Promise<void>;
  toggleLike: (id: string) => void;
  patchItem: (id: string, patch: Partial<Pick<GalleryItem, "tags" | "category" | "name" | "width" | "height">>) => void;
  removeRoot: (rootId: string) => Promise<void>;
  publish: (spec: {
    name: string;
    projectId: string;
    projectName: string;
    blobKey?: string;
    posterKey?: string;
    width?: number;
    height?: number;
  }) => void;
}

export const useGallery = create<GalleryState>((set, get) => {
  const persist = (item: GalleryItem) => void getDb().then((d) => d.put("items", item));

  return {
    ready: false,
    items: {},
    roots: [],

    init: async () => {
      if (get().ready) return;
      const d = await getDb();
      const items: Record<string, GalleryItem> = {};
      for (const it of (await d.getAll("items")) as GalleryItem[]) items[it.id] = it;
      const roots = (await d.getAll("roots")) as GalleryRoot[];
      set({ ready: true, items, roots });
    },

    addRoot: async () => {
      if (!isTauri) return;
      const path = await openDialog({ directory: true, title: "Add an image folder to the Gallery" });
      if (typeof path !== "string") return;
      const root: GalleryRoot = { id: newId("groot"), path, name: path.split(/[\\/]/).pop() || path };
      await getDb().then((d) => d.put("roots", root));
      set((s) => ({ roots: [...s.roots, root] }));
      await get().rescan();
    },

    rescan: async () => {
      if (!isTauri) return;
      const d = await getDb();
      const byPath = new Map(
        Object.values(get().items)
          .filter((it) => it.source.kind === "fs")
          .map((it) => [(it.source as { absPath: string }).absPath, it]),
      );
      const seen = new Set<string>();
      for (const root of get().roots) {
        const files: string[] = [];
        try {
          await walkImages(root.path, files);
        } catch {
          continue; // root missing — its items drop below
        }
        for (const abs of files) {
          seen.add(abs);
          if (byPath.has(abs)) continue;
          const item: GalleryItem = {
            id: newId("gimg"),
            name: abs.split(/[\\/]/).pop() || abs,
            source: { kind: "fs", rootId: root.id, absPath: abs },
            tags: [],
            addedAt: Date.now(),
          };
          await d.put("items", item);
          set((s) => ({ items: { ...s.items, [item.id]: item } }));
        }
      }
      // files that vanished (or whose root did) leave the gallery
      for (const [abs, it] of byPath) {
        if (seen.has(abs)) continue;
        await d.delete("items", it.id);
        set((s) => {
          const items = { ...s.items };
          delete items[it.id];
          return { items };
        });
      }
      log("gallery", `scan complete — ${Object.keys(get().items).length} image(s)`);
    },

    toggleLike: (id) => {
      const it = get().items[id];
      if (!it) return;
      const next = { ...it, liked: !it.liked };
      set((s) => ({ items: { ...s.items, [id]: next } }));
      persist(next);
    },

    patchItem: (id, patch) => {
      const it = get().items[id];
      if (!it) return;
      const next = { ...it, ...patch };
      set((s) => ({ items: { ...s.items, [id]: next } }));
      persist(next);
    },

    removeRoot: async (rootId) => {
      const d = await getDb();
      await d.delete("roots", rootId);
      const removed = Object.values(get().items).filter(
        (it) => it.source.kind === "fs" && it.source.rootId === rootId,
      );
      for (const it of removed) await d.delete("items", it.id);
      set((s) => ({
        roots: s.roots.filter((r) => r.id !== rootId),
        items: Object.fromEntries(Object.entries(s.items).filter(([, it]) => !removed.includes(it))),
      }));
    },

    // DEPRECATED (Phase 0): no reader UI remains after GalleryView/GalleryDock were
    // retired and the library migration deletes broll-gallery. Removal is a
    // product decision — see docs/architecture/17-kernel-and-plugins.md.
    publish: (spec) => {
      // one publish per identity (blob) per project
      const dupe = Object.values(get().items).find(
        (it) =>
          it.source.kind === "published" &&
          it.source.projectId === spec.projectId &&
          (it.source.blobKey ?? it.source.posterKey) === (spec.blobKey ?? spec.posterKey),
      );
      if (dupe) return;
      const item: GalleryItem = {
        id: newId("gimg"),
        name: spec.name,
        source: {
          kind: "published",
          projectId: spec.projectId,
          projectName: spec.projectName,
          blobKey: spec.blobKey,
          posterKey: spec.posterKey,
        },
        tags: [],
        category: `From: ${spec.projectName}`,
        width: spec.width,
        height: spec.height,
        addedAt: Date.now(),
      };
      set((s) => ({ items: { ...s.items, [item.id]: item } }));
      persist(item);
      log("gallery", `published "${spec.name}" from ${spec.projectName}`);
    },
  };
});

/* ------------------- canvas-image identity, dedupe, counts ------------------ */

export interface CanvasImage {
  /** a representative node id (for assignment/fullscreen) */
  nodeId: string;
  identity: string;
  name: string;
  blobKey?: string;
  posterKey?: string;
  path?: string;
  liked?: boolean;
  /** how many video gens use this image as their START frame */
  startUses: number;
}

export function imageIdentity(d: { blobKey?: string; posterKey?: string; path?: string }): string {
  return d.blobKey ?? d.posterKey ?? d.path ?? "";
}

/** Every distinct image on the canvas (frame clones fold into their
 *  original), with start-frame usage counts. */
export function canvasImages(nodes: Node[], edges: { source: string; target: string; data?: unknown }[]): CanvasImage[] {
  const map = new Map<string, CanvasImage>();
  for (const n of nodes) {
    const d = n.data as { kind?: string; name?: string; blobKey?: string; posterKey?: string; path?: string; liked?: boolean; status?: string };
    const isImage = (n.type === "asset" && d.kind === "image") || (n.type === "genImage" && d.status === "ready");
    if (!isImage) continue;
    const identity = imageIdentity(d);
    if (!identity) continue;
    const existing = map.get(identity);
    if (existing) {
      existing.liked = existing.liked || !!d.liked;
      continue;
    }
    map.set(identity, {
      nodeId: n.id,
      identity,
      name: d.name ?? "image",
      blobKey: d.blobKey,
      posterKey: d.posterKey,
      path: d.path,
      liked: !!d.liked,
      startUses: 0,
    });
  }
  // count start-frame edges by the SOURCE node's identity
  const byNode = new Map(nodes.map((n) => [n.id, n]));
  for (const e of edges) {
    const data = e.data as { kind?: string; slot?: string } | undefined;
    if (data?.kind !== "ref" || data.slot !== "first") continue;
    const src = byNode.get(e.source);
    if (!src) continue;
    const identity = imageIdentity(src.data as { blobKey?: string; posterKey?: string; path?: string });
    const entry = map.get(identity);
    if (entry) entry.startUses++;
  }
  return [...map.values()].sort((a, b) => Number(!!b.liked) - Number(!!a.liked));
}
