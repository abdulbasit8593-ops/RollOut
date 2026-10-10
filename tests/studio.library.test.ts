/**
 * Library items in the Studio (2026-10-11): a `library:<itemId>` in a pool id list names a Library item — any canvas's
 * clip or a scanned folder's — and lands as an ordinary clip whose handle is the item's bytes (the blob store, else
 * its first disk location). The Studio reaches the Library ONLY through the seam (src/state/libraryAccess.ts), so
 * these tests fill the seam with a store of their own and never touch the plugin.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { create } from "zustand";
import type { LibraryItem } from "../src/kernel/protocol/libraryTypes";
import { setLibraryAccess, type LibraryStoreView } from "../src/state/libraryAccess";
import { clipInputOf, clipsFromPool, ensureLibraryEntries, isLibraryId, libraryEntriesOf, libraryEntryOf, libraryIdOf, libraryPoolEntry, LIBRARY_PREFIX, useStudio } from "../src/plugins/studio/store";
import { clipInputOfCard } from "../src/plugins/studio/canvasSequences";
import { buildClip } from "../src/plugins/studio/timeline/ops";
import { readyVideoPool } from "../src/kernel/media/pool";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

const item = (id: string, extra: Partial<LibraryItem>): LibraryItem => ({ id, hash: id, size: 1, locations: [], name: id, description: "", categories: [], tags: [], stars: 0, color: null, addedAt: 0, updatedAt: 0, ...extra });

const ITEMS: Record<string, LibraryItem> = {
  br_blob: item("br_blob", { name: "morgue door", mediaKind: "video", durationSec: 4.5, width: 1080, height: 1920, posterKey: "poster:genvid:x", mediaBlobKey: "genvid:x", tags: ["broll"], categories: ["b-roll"] }),
  br_disk: item("br_disk", { name: "walk.mp4", mediaKind: "video", durationSec: 6, locations: [{ rootId: "r1", relPath: "walk.mp4" }] }),
  br_img: item("br_img", { name: "sheet.png", mediaKind: "image", width: 1024, height: 1024, locations: [{ rootId: "r1", relPath: "sheet.png" }] }),
  br_gone: item("br_gone", { name: "lost.mp4", mediaKind: "video", missing: true, locations: [{ rootId: "r1", relPath: "lost.mp4" }] }),
  br_nowhere: item("br_nowhere", { name: "nowhere", mediaKind: "video" }),
};

let inits = 0;
const fakeStore = create<LibraryStoreView>(() => ({
  items: ITEMS,
  roots: [{ id: "r1", path: "C:/broll", name: "broll", addedAt: 0 }],
  init: async () => {
    inits++;
  },
  updateItem: () => {},
  purgeCanvasRoot: () => {},
  retargetCanvasRoot: () => {},
  pruneCanvasRoots: () => {},
}));
const handleOf = (it: LibraryItem) => (it.mediaBlobKey ? { src: "blob" as const, key: it.mediaBlobKey } : it.locations[0] ? { src: "file" as const, path: `C:/broll/${it.locations[0].relPath}` } : null);

afterEach(() => setLibraryAccess(null));

describe("library:<id> in the Studio", () => {
  it("names a Library item; the entry carries the item's facts and its handle, never bytes; an item with no bytes is no entry", () => {
    expect(isLibraryId("library:br_blob")).toBe(true);
    expect(isLibraryId("v1")).toBe(false);
    expect(libraryIdOf(`${LIBRARY_PREFIX}br_blob`)).toBe("br_blob");
    const e = libraryPoolEntry(ITEMS.br_blob, handleOf(ITEMS.br_blob))!;
    expect(e).toEqual({
      nodeId: "library:br_blob",
      nodeType: "library",
      name: "morgue door",
      handle: { src: "blob", key: "genvid:x" },
      meta: { kind: "video", durationSec: 4.5, width: 1080, height: 1920, posterKey: "poster:genvid:x", tags: ["broll"], categories: ["b-roll"] },
    });
    expect(libraryPoolEntry(ITEMS.br_nowhere, null)).toBeNull();
    // the pane's list: every item with bytes, a missing file left out
    expect(libraryEntriesOf(ITEMS, handleOf).map((x) => x.nodeId)).toEqual(["library:br_blob", "library:br_disk", "library:br_img"]);
  });

  it("clipsFromPool resolves library ids through the seam into clips (video, image), refuses an unknown or byteless item with NOT_FOUND naming library.list, and is off with the plugin", async () => {
    expect(libraryEntryOf("br_blob")).toBeNull(); // the seam is empty: the plugin is off
    await expect(ensureLibraryEntries(["library:br_blob"])).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    setLibraryAccess({ store: fakeStore, useItemSrc: () => null, EmbedView: null, takeScreenshot: async () => {}, itemHandle: handleOf });
    await ensureLibraryEntries(["v1"]); // no library id: the Library is not asked to load
    expect(inits).toBe(0);
    await ensureLibraryEntries(["library:br_blob"]);
    expect(inits).toBe(1);
    const clips = clipsFromPool(["library:br_blob", "library:br_img", "library:br_disk"]);
    expect(clips.map((c) => [c.kind, c.nodeId, c.name, c.handle, c.sourceDurationSec, c.requested])).toEqual([
      ["video", "library:br_blob", "morgue door", { src: "blob", key: "genvid:x" }, 4.5, false],
      ["image", "library:br_img", "sheet.png", { src: "file", path: "C:/broll/sheet.png" }, undefined, false],
      ["video", "library:br_disk", "walk.mp4", { src: "file", path: "C:/broll/walk.mp4" }, 6, false],
    ]);
    expect(clips[0].posterKey).toBe("poster:genvid:x");
    for (const bad of ["library:br_zzz", "library:br_nowhere"]) {
      try {
        clipsFromPool([bad]);
        throw new Error("should refuse");
      } catch (err) {
        expect((err as { code: string }).code).toBe("NOT_FOUND");
        expect(String((err as { detail?: string }).detail)).toContain("library.list");
      }
    }
  });

  it("a card's grade travels into the cut (the pool entry carries node.data.adjust; clipInputOf / clipInputOfCard parse it; identity or malformed = no grade)", () => {
    const graded = mergeAdjust(defaultAdjust(), { effects: { feather: 30, vignette: 10 } });
    const nodes = [
      { id: "g", type: "genVideo", data: { blobKey: "genvid:g", name: "graded", durationSec: 5, adjust: graded } },
      { id: "i", type: "genVideo", data: { blobKey: "genvid:i", name: "identity", durationSec: 5, adjust: defaultAdjust() } },
      { id: "m", type: "genVideo", data: { blobKey: "genvid:m", name: "malformed", durationSec: 5, adjust: { effects: "no" } } },
      { id: "n", type: "genVideo", data: { blobKey: "genvid:n", name: "none", durationSec: 5 } },
    ];
    const pool = readyVideoPool(nodes as never);
    expect(pool.map((e) => [e.nodeId, e.adjust !== undefined])).toEqual([["g", true], ["i", true], ["m", true], ["n", false]]);
    const inputs = pool.map(clipInputOf);
    expect(inputs[0].adjust).toEqual(graded);
    expect(inputs[1].adjust).toBeUndefined();
    expect(inputs[2].adjust).toBeUndefined();
    expect(inputs[3].adjust).toBeUndefined();
    expect(buildClip(inputs[0]).adjust).toEqual(graded);
    expect(buildClip(inputs[1]).adjust).toBeUndefined();
    // the strip's copy of a card carries it the same way
    expect(clipInputOfCard(nodes[0] as never)?.adjust).toEqual(graded);
    expect(clipInputOfCard(nodes[1] as never)?.adjust).toBeUndefined();
  });

  it("a Library tile's selection survives a pool refresh (the pool prunes only its own ids)", () => {
    useStudio.setState({ selected: ["library:br_blob", "v-gone"] });
    useStudio.getState().refreshPool();
    expect(useStudio.getState().selected).toEqual(["library:br_blob"]);
  });
});
