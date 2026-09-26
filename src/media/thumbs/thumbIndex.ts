/**
 * The thumb index (the media standard S3): ONE in-memory Set of every
 * `thumb:` key in the blob store, loaded once per session with ONE
 * `listKeys("thumb:")` (keys only — no picture is read). It answers "does
 * this card's thumbnail exist?" with no IndexedDB read, so a canvas open,
 * the back-fill and the `picture` job never probe the store key by key.
 *
 * `storePicture` / `storeThumb` (src/media/pictures.ts) add to it; a replaced
 * picture removes its thumb until the new one is made. A storage adapter
 * without `listKeys` makes the index NOT authoritative: `has` then only
 * knows the keys written this session, and the jobs check the store itself.
 */
import { getStorage } from "../../storage/storage";
import { THUMB_PREFIX } from "../../kernel/media/pictureKeys";

export interface ThumbIndex {
  /** loads the index once (later calls share the first load); never rejects */
  ready(): Promise<void>;
  /** the listing has arrived (or failed) */
  readonly loaded: boolean;
  /** the listing came from the store: a key that is not in the set is not in the store */
  readonly authoritative: boolean;
  has(thumbKey: string): boolean;
  add(thumbKey: string): void;
  delete(thumbKey: string): void;
  size(): number;
  /** tests / a factory reset: forget everything, load again on the next `ready` */
  reset(): void;
}

export type ListKeys = (prefix: string) => Promise<string[]>;

/** `lister()` is asked at load time (the app's storage adapter may be swapped after module evaluation) */
export function createThumbIndex(lister: () => ListKeys | null): ThumbIndex {
  const keys = new Set<string>();
  /** removed while the listing was in flight: the listing must not bring them back */
  const removed = new Set<string>();
  let loading: Promise<void> | null = null;
  let loaded = false;
  let authoritative = false;

  const index: ThumbIndex = {
    ready() {
      if (!loading) {
        loading = (async () => {
          const list = lister();
          if (!list) {
            loaded = true;
            return;
          }
          try {
            for (const k of await list(THUMB_PREFIX)) if (!removed.has(k)) keys.add(k);
            authoritative = true;
          } catch {
            authoritative = false; // a failed listing: the jobs check the store themselves
          } finally {
            removed.clear();
            loaded = true;
          }
        })();
      }
      return loading;
    },
    get loaded() {
      return loaded;
    },
    get authoritative() {
      return authoritative;
    },
    has: (k) => keys.has(k),
    add(k) {
      keys.add(k);
      removed.delete(k);
    },
    delete(k) {
      keys.delete(k);
      if (!loaded) removed.add(k);
    },
    size: () => keys.size,
    reset() {
      keys.clear();
      removed.clear();
      loading = null;
      loaded = false;
      authoritative = false;
    },
  };
  return index;
}

/** THE app index — over the current storage adapter's `listKeys` */
export const thumbIndex: ThumbIndex = createThumbIndex(() => {
  const s = getStorage();
  return s.listKeys ? (prefix) => s.listKeys!(prefix) : null;
});
