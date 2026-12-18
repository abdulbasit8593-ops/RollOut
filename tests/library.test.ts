/**
 * The library's pure core: content-addressed ids, cross-directory dedupe,
 * missing tracking, manifest round-trips, filtering.
 */
import { describe, expect, it } from "vitest";
import {
  applyFilters,
  buildId,
  dropRoot,
  filenameStem,
  isVideoFile,
  mergeScan,
  parseManifest,
  parseQuery,
  sanitizeFilename,
  toManifest,
  upsertExternalItem,
  facetsOfCard,
  visibleLibraryItems,
  visibleLibraryRoots,
} from "../src/plugins/library/libraryCore";
import { EMPTY_FILTERS, type LibraryItem } from "../src/plugins/library/types";

const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

describe("ids & names", () => {
  it("derives a stable short id from the content hash", () => {
    expect(buildId(HASH_A)).toBe(`br_${"a".repeat(16)}`);
  });
  it("recognizes video files and strips extensions", () => {
    expect(isVideoFile("clips/Ocean.MP4")).toBe(true);
    expect(isVideoFile("readme.txt")).toBe(false);
    expect(filenameStem("clips/ocean waves.mp4")).toBe("ocean waves");
  });
});

describe("mergeScan — dedupe & missing", () => {
  it("identical bytes in two directories collapse into ONE item with two locations", () => {
    let items: Record<string, LibraryItem> = {};
    items = mergeScan(items, "rootA", [{ relPath: "a/ocean.mp4", size: 100, hash: HASH_A }], null, 1000);
    items = mergeScan(items, "rootB", [{ relPath: "copy/ocean-final.mp4", size: 100, hash: HASH_A }], null, 2000);

    const list = Object.values(items);
    expect(list).toHaveLength(1);
    expect(list[0].locations).toHaveLength(2);
    expect(list[0].name).toBe("ocean"); // first sighting names it
  });

  it("a vanished file flips to missing but KEEPS its metadata; reappearing revives it", () => {
    let items = mergeScan({}, "rootA", [{ relPath: "x.mp4", size: 5, hash: HASH_B }], null, 1000);
    const id = buildId(HASH_B);
    items[id] = { ...items[id], tags: ["hero"], stars: 4 };

    items = mergeScan(items, "rootA", [], null, 2000); // rescan: file gone
    expect(items[id].missing).toBe(true);
    expect(items[id].tags).toEqual(["hero"]);
    expect(items[id].stars).toBe(4);

    items = mergeScan(items, "rootA", [{ relPath: "moved/x.mp4", size: 5, hash: HASH_B }], null, 3000);
    expect(items[id].missing).toBe(false);
    expect(items[id].locations[0].relPath).toBe("moved/x.mp4");
  });

  it("dropRoot deletes a root's items outright (no offline ghosts)", () => {
    const items = {
      a: { id: "a", locations: [{ rootId: "r1", relPath: "x.mp4" }], name: "x" },
      b: { id: "b", locations: [{ rootId: "r1", relPath: "y.mp4" }, { rootId: "r2", relPath: "y.mp4" }], name: "y" },
      c: { id: "c", locations: [{ rootId: "r1", relPath: "z.mp4" }], mediaBlobKey: "blob:z", name: "z" },
    } as never;
    const next = dropRoot(items, "r1");
    expect(next.a).toBeUndefined(); // only home removed → item gone
    expect(next.b.locations).toHaveLength(1); // second home survives
    expect(next.c).toBeDefined(); // app-owned bytes survive as offline-safe
  });
});

describe("manifest round-trip", () => {
  it("a new machine adopts metadata from the sidecar", () => {
    // machine 1: catalog + annotate + export
    let items = mergeScan({}, "root1", [{ relPath: "clips/x.mp4", size: 9, hash: HASH_A }], null, 1000);
    const id = buildId(HASH_A);
    items[id] = { ...items[id], name: "Hero pour shot", tags: ["pour", "hero"], stars: 5, color: "teal" };
    const manifest = toManifest(items, "root1", 2000);

    // machine 2: fresh library, same folder (different root id), manifest present
    const reparsed = parseManifest(JSON.stringify(manifest));
    expect(reparsed).not.toBeNull();
    const fresh = mergeScan({}, "rootZ", [{ relPath: "clips/x.mp4", size: 9, hash: HASH_A }], reparsed, 5000);
    expect(fresh[id].name).toBe("Hero pour shot");
    expect(fresh[id].tags).toEqual(["pour", "hero"]);
    expect(fresh[id].stars).toBe(5);
    expect(fresh[id].color).toBe("teal");
  });

  it("manifests only carry items that live in that root", () => {
    let items = mergeScan({}, "rootA", [{ relPath: "a.mp4", size: 1, hash: HASH_A }], null, 1000);
    items = mergeScan(items, "rootB", [{ relPath: "b.mp4", size: 2, hash: HASH_B }], null, 1000);
    const m = toManifest(items, "rootA", 2000);
    expect(Object.keys(m.items)).toEqual([buildId(HASH_A)]);
    expect(m.items[buildId(HASH_A)].relPaths).toEqual(["a.mp4"]);
  });
});

describe("filters", () => {
  const mk = (over: Partial<LibraryItem>): LibraryItem => ({
    id: over.id ?? "br_x",
    hash: "h",
    size: 1,
    locations: over.locations ?? [{ rootId: "r1", relPath: "x.mp4" }],
    name: "clip",
    description: "",
    categories: [],
    tags: [],
    stars: 0,
    color: null,
    addedAt: 0,
    updatedAt: 0,
    ...over,
  });

  it("combines root, query, tags, stars and color filters", () => {
    const items = [
      mk({ id: "1", name: "Ocean sunrise", tags: ["water"], stars: 5, color: "teal" }),
      mk({ id: "2", name: "Desert dune", tags: ["sand"], stars: 2, locations: [{ rootId: "r2", relPath: "d.mp4" }] }),
      mk({ id: "3", name: "Ocean storm", tags: ["water", "dark"], stars: 3 }),
    ];
    expect(applyFilters(items, { ...EMPTY_FILTERS, query: "ocean" }).map((i) => i.id)).toEqual(["1", "3"]);
    expect(applyFilters(items, { ...EMPTY_FILTERS, tags: ["water", "dark"] }).map((i) => i.id)).toEqual(["3"]);
    expect(applyFilters(items, { ...EMPTY_FILTERS, minStars: 3, sort: "stars" }).map((i) => i.id)).toEqual(["1", "3"]);
    expect(applyFilters(items, { ...EMPTY_FILTERS, rootId: "r2" }).map((i) => i.id)).toEqual(["2"]);
    expect(applyFilters(items, { ...EMPTY_FILTERS, colors: ["teal"] }).map((i) => i.id)).toEqual(["1"]);
  });
});

describe("search grammar & edits", () => {
  it("parses @category and #tag tokens out of the query text", () => {
    const q = parseQuery("@product golden #pour  hour");
    expect(q.categories).toEqual(["product"]);
    expect(q.tags).toEqual(["pour"]);
    expect(q.text).toBe("golden hour");
  });

  it("applyFilters honors the grammar", () => {
    const base = {
      hash: "h", size: 1, description: "", stars: 0 as const, color: null,
      addedAt: 0, updatedAt: 0, locations: [{ rootId: "r", relPath: "x.mp4" }],
    };
    const items: LibraryItem[] = [
      { ...base, id: "1", name: "Golden pour", categories: ["product"], tags: ["pour"] },
      { ...base, id: "2", name: "Golden field", categories: ["lifestyle"], tags: ["outdoor"] },
    ];
    expect(applyFilters(items, { ...EMPTY_FILTERS, query: "@product #pour" }).map((i) => i.id)).toEqual(["1"]);
    expect(applyFilters(items, { ...EMPTY_FILTERS, query: "golden" })).toHaveLength(2);
  });

  it("trim/speed edits ride the manifest round-trip", () => {
    let items = mergeScan({}, "r1", [{ relPath: "x.mp4", size: 9, hash: HASH_A }], null, 1000);
    const id = buildId(HASH_A);
    items[id] = { ...items[id], edit: { inSec: 1.2, outSec: 4.8, speed: 1.05 } };
    const manifest = toManifest(items, "r1", 2000);
    const fresh = mergeScan({}, "rZ", [{ relPath: "x.mp4", size: 9, hash: HASH_A }], parseManifest(JSON.stringify(manifest)), 3000);
    expect(fresh[id].edit).toEqual({ inSec: 1.2, outSec: 4.8, speed: 1.05 });
  });

  it("sanitizes names into safe filenames", () => {
    expect(sanitizeFilename('Ocean: "hero" <pour>/v2')).toBe("Ocean hero pour v2");
    expect(sanitizeFilename("   ")).toBe("clip");
  });
});

describe("canvas-sent clips (upsertExternalItem)", () => {
  it("dedupes by content: sending the same bytes twice = one item, one location", () => {
    let items: Record<string, LibraryItem> = {};
    const entry = { hash: HASH_A, size: 500, name: "Pour hero", relKey: "gen/abc.webm", durationSec: 8 };
    let r = upsertExternalItem(items, "canvasRoot", entry, 1000);
    r = upsertExternalItem(r.items, "canvasRoot", entry, 2000);
    items = r.items;
    expect(Object.values(items)).toHaveLength(1);
    expect(items[r.id].locations).toHaveLength(1);
    expect(items[r.id].name).toBe("Pour hero");
  });

  it("a card's #tags / @categories file with it (facetsOfCard: strings only, trimmed, deduped) and join an existing item's as a union (2026-10-11)", () => {
    expect(facetsOfCard({ tags: ["broll", " broll ", "", 3, "coroner"], categories: "nope" })).toEqual({ tags: ["broll", "coroner"] });
    expect(facetsOfCard({})).toEqual({});
    const made = upsertExternalItem({}, "canvasRoot", { hash: HASH_A, size: 1, name: "a", relKey: "gen/a", tags: ["broll"], categories: ["b-roll"] }, 1);
    expect(made.items[made.id]).toMatchObject({ tags: ["broll"], categories: ["b-roll"] });
    const again = upsertExternalItem(made.items, "canvasRoot", { hash: HASH_A, size: 1, name: "a", relKey: "gen/a", tags: ["coroner", "broll"] }, 2);
    expect(again.items[again.id]).toMatchObject({ tags: ["broll", "coroner"], categories: ["b-roll"] });
  });

  it("a canvas clip matching a scanned file merges into the SAME item", () => {
    let items = mergeScan({}, "fsRoot", [{ relPath: "x.webm", size: 500, hash: HASH_A }], null, 1000);
    const r = upsertExternalItem(items, "canvasRoot", { hash: HASH_A, size: 500, name: "dup", relKey: "gen/x" }, 2000);
    expect(Object.values(r.items)).toHaveLength(1);
    expect(r.items[r.id].locations).toHaveLength(2);
  });
});

describe("project scoping & ghost isolation (visibleLibraryRoots / visibleLibraryItems)", () => {
  const roots = [
    { id: "fs1", kind: "fs" as const, path: "C:/broll", name: "broll", addedAt: 0 },
    { id: "cA", kind: "canvas" as const, path: "canvas://ca", name: "Canvas A", addedAt: 0, projectId: "projA" },
    { id: "cB", kind: "canvas" as const, path: "canvas://cb", name: "Canvas B", addedAt: 0, projectId: "projB" },
    { id: "cLegacy", kind: "canvas" as const, path: "canvas://cl", name: "Legacy Canvas", addedAt: 0 },
  ];
  const mk = (id: string, rootIds: string[], mediaBlobKey?: string): LibraryItem => ({
    id,
    hash: id,
    size: 1,
    locations: rootIds.map((rootId) => ({ rootId, relPath: `${id}.mp4` })),
    mediaBlobKey,
    name: id,
    description: "",
    categories: [],
    tags: [],
    stars: 0,
    color: null,
    addedAt: 0,
    updatedAt: 0,
  });
  const items = [
    mk("disk", ["fs1"]),
    mk("onlyA", ["cA"], "blob:a"),
    mk("onlyB", ["cB"], "blob:b"),
    mk("legacy", ["cLegacy"], "blob:l"),
    mk("orphan", [], "blob:ghost"),
    mk("deadRoot", ["removed_root"]),
    mk("shared", ["fs1", "cB"]),
  ];

  it("excludes other projects' canvas roots, unstamped legacy canvas roots, and orphaned/removed-root items", () => {
    expect(visibleLibraryRoots(roots, "projA").map((r) => r.id)).toEqual(["fs1", "cA"]);
    expect(visibleLibraryItems(items, roots, "projA").map((i) => i.id)).toEqual(["disk", "onlyA", "shared"]);
    expect(visibleLibraryItems(items, roots, "projB").map((i) => i.id)).toEqual(["disk", "onlyB", "shared"]);
    expect(visibleLibraryItems(items, roots, null).map((i) => i.id)).toEqual(["disk", "shared"]);
  });

  it("returns zero items when all directories and canvas roots are removed", () => {
    expect(visibleLibraryItems(items, [], "projA")).toEqual([]);
  });
});
