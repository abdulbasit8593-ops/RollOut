/**
 * State + persistence for the Prompts library. Prompts live in their own
 * IndexedDB ('broll-prompts'); image bytes go into the shared blob store
 * under `promptimg:` keys so covers/tiles render through the normal poster
 * URL cache.
 */
import { create } from "zustand";
import { openDB, type IDBPDatabase } from "idb";
import { registerDbCloser } from "../kernel/services/databases";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { readFile } from "@tauri-apps/plugin-fs";
import { getStorage } from "../storage/storage";
import { primePosterUrl } from "../media/posterUrls";
import { isTauri } from "../platform/platform";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import { nextVersionName } from "./promptsCore";
import type { PromptEntry, PromptFilters, PromptImage, PromptKind, PromptVersion } from "./types";

let db: Promise<IDBPDatabase> | null = null;
function getDb(): Promise<IDBPDatabase> {
  if (!db) {
    db = openDB("broll-prompts", 1, {
      upgrade(d) {
        d.createObjectStore("prompts", { keyPath: "id" });
      },
    });
  }
  return db;
}
registerDbCloser("broll-prompts", async () => {
  const p = db;
  db = null;
  if (p) (await p).close();
});

async function imageDims(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bmp = await createImageBitmap(blob);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return {};
  }
}

/** Chromium clipboards want PNG — transcode whatever we stored. */
export async function copyImageToClipboard(blobKey: string): Promise<boolean> {
  try {
    const blob = await getStorage().getPoster(blobKey);
    if (!blob) return false;
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    const png = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    if (!png) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return true;
  } catch (err) {
    console.warn("prompts.clipboard", String(err));
    return false;
  }
}

interface PromptsState {
  ready: boolean;
  prompts: Record<string, PromptEntry>;
  selectedId: string | null;
  /** which version is active per prompt (ui memory) */
  activeVersion: Record<string, string>;
  filters: PromptFilters;

  init: () => Promise<void>;
  createPrompt: (kind?: PromptKind) => string;
  deletePrompt: (id: string) => void;
  updatePrompt: (id: string, patch: Partial<PromptEntry>) => void;
  select: (id: string | null) => void;
  setFilters: (patch: Partial<PromptFilters>) => void;

  addVersion: (promptId: string) => void;
  renameVersion: (promptId: string, versionId: string, name: string) => void;
  deleteVersion: (promptId: string, versionId: string) => void;
  setVersionText: (promptId: string, versionId: string, text: string) => void;
  setActiveVersion: (promptId: string, versionId: string) => void;

  addImages: (promptId: string, versionId: string) => Promise<void>;
  removeImage: (promptId: string, versionId: string, imageId: string) => void;
}

let initOnce: Promise<void> | null = null;
/** Tests only: forget the memoized load so initApp can be exercised again. */
export function _resetInitForTests(): void {
  initOnce = null;
} // one in-flight init (Phase 5, G9)
export const usePrompts = create<PromptsState>((set, get) => {
  const persist = (id: string) => {
    const p = get().prompts[id];
    if (p) void getDb().then((d) => d.put("prompts", p));
  };

  const patchVersion = (
    promptId: string,
    versionId: string,
    fn: (v: PromptVersion) => PromptVersion,
  ) => {
    const p = get().prompts[promptId];
    if (!p) return;
    const next: PromptEntry = {
      ...p,
      versions: p.versions.map((v) => (v.id === versionId ? fn(v) : v)),
      updatedAt: Date.now(),
    };
    set((s) => ({ prompts: { ...s.prompts, [promptId]: next } }));
    persist(promptId);
  };

  return {
    ready: false,
    prompts: {},
    selectedId: null,
    activeVersion: {},
    filters: { query: "", kind: "all" },

    init: () =>
      initOnce ??
      (initOnce = (async () => {
        if (get().ready) return;
        const d = await getDb();
        const all = (await d.getAll("prompts")) as PromptEntry[];
        const map: Record<string, PromptEntry> = {};
        for (const p of all) map[p.id] = p; // no eager image warm-up: tiles resolve lazily through usePosterUrl (G9)
        set({ ready: true, prompts: map });
      })().catch((e: unknown) => {
        initOnce = null; // a failed load is retryable (review M3)
        throw e;
      })),

    createPrompt: (kind = "image") => {
      const id = newId("prompt");
      const entry: PromptEntry = {
        id,
        title: "New prompt",
        kind,
        versions: [
          { id: newId("ver"), name: "Human", text: "", images: [] },
          { id: newId("ver"), name: "Objects", text: "", images: [] },
        ],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      set((s) => ({
        prompts: { ...s.prompts, [id]: entry },
        selectedId: id,
        activeVersion: { ...s.activeVersion, [id]: entry.versions[0].id },
      }));
      persist(id);
      return id;
    },

    deletePrompt: (id) => {
      const p = get().prompts[id];
      if (!p) return;
      for (const v of p.versions) for (const img of v.images) void getStorage().deletePoster?.(img.blobKey);
      set((s) => {
        const prompts = { ...s.prompts };
        delete prompts[id];
        return { prompts, selectedId: s.selectedId === id ? null : s.selectedId };
      });
      void getDb().then((d) => d.delete("prompts", id));
    },

    updatePrompt: (id, patch) => {
      const p = get().prompts[id];
      if (!p) return;
      set((s) => ({ prompts: { ...s.prompts, [id]: { ...p, ...patch, updatedAt: Date.now() } } }));
      persist(id);
    },

    select: (id) => set({ selectedId: id }),
    setFilters: (patch) => set((s) => ({ filters: { ...s.filters, ...patch } })),

    addVersion: (promptId) => {
      const p = get().prompts[promptId];
      if (!p) return;
      const version: PromptVersion = {
        id: newId("ver"),
        name: nextVersionName(p.versions.map((v) => v.name)),
        text: "",
        images: [],
      };
      get().updatePrompt(promptId, { versions: [...p.versions, version] });
      set((s) => ({ activeVersion: { ...s.activeVersion, [promptId]: version.id } }));
    },

    renameVersion: (promptId, versionId, name) =>
      patchVersion(promptId, versionId, (v) => ({ ...v, name: name.trim() || v.name })),

    deleteVersion: (promptId, versionId) => {
      const p = get().prompts[promptId];
      if (!p || p.versions.length < 2) return; // always keep one
      const gone = p.versions.find((v) => v.id === versionId);
      for (const img of gone?.images ?? []) void getStorage().deletePoster?.(img.blobKey);
      get().updatePrompt(promptId, { versions: p.versions.filter((v) => v.id !== versionId) });
      set((s) => ({
        activeVersion: { ...s.activeVersion, [promptId]: p.versions.find((v) => v.id !== versionId)!.id },
      }));
    },

    setVersionText: (promptId, versionId, text) =>
      patchVersion(promptId, versionId, (v) => ({ ...v, text })),

    setActiveVersion: (promptId, versionId) =>
      set((s) => ({ activeVersion: { ...s.activeVersion, [promptId]: versionId } })),

    addImages: async (promptId, versionId) => {
      const blobs: { blob: Blob; name: string }[] = [];
      if (isTauri) {
        const picked = await openDialog({
          multiple: true,
          title: "Add example images",
          filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
        });
        const paths = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
        for (const path of paths) {
          const bytes = await readFile(path);
          const ext = path.split(".").pop()?.toLowerCase();
          const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
          blobs.push({ blob: new Blob([new Uint8Array(bytes)], { type }), name: path });
        }
      } else {
        const files = await new Promise<File[]>((res) => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.multiple = true;
          input.onchange = () => res(Array.from(input.files ?? []));
          input.click();
        });
        blobs.push(...files.map((f) => ({ blob: f as Blob, name: f.name })));
      }
      if (blobs.length === 0) return;

      const images: PromptImage[] = [];
      for (const { blob } of blobs) {
        const id = newId("pimg");
        const blobKey = `promptimg:${id}`;
        await getStorage().setPoster(blobKey, blob);
        primePosterUrl(blobKey, blob);
        images.push({ id, blobKey, ...(await imageDims(blob)), addedAt: Date.now() });
      }
      patchVersion(promptId, versionId, (v) => ({ ...v, images: [...v.images, ...images] }));
      useApp.getState().toast(`Added ${images.length} image${images.length > 1 ? "s" : ""}`);
    },

    removeImage: (promptId, versionId, imageId) => {
      const p = get().prompts[promptId];
      const img = p?.versions.find((v) => v.id === versionId)?.images.find((i) => i.id === imageId);
      if (img) void getStorage().deletePoster?.(img.blobKey);
      patchVersion(promptId, versionId, (v) => ({ ...v, images: v.images.filter((i) => i.id !== imageId) }));
    },
  };
});
