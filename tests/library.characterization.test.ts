/**
 * FP1-6 — characterization of the Library BEFORE and AFTER the move to a
 * plugin: the pure brain (ids, kinds, the search grammar, filters, the
 * manifest contract) answers exactly as it did from src/library/ — the deep
 * proofs live in tests/library.test.ts (scanning, dedupe, offline, export
 * names, canvas-sent clips); this file pins the moved SURFACES and the
 * contracts a plugin conversion could silently bend: the `br_` id from the
 * content fingerprint, `broll-library` as the sidecar schema AND the database
 * name, the grammar tokens, and the item's trim + speed shape the new
 * `library.setItemEdit` command writes.
 */
import { describe, expect, it } from "vitest";
import { applyFilters, buildId, isMediaFile, isVideoFile, mediaKindOf, parseManifest, parseQuery, sanitizeFilename, toManifest } from "../src/plugins/library/libraryCore";
import { fingerprintBlob } from "../src/plugins/library/libraryFs";
import type { LibraryFilters, LibraryItem, LibraryRoot } from "../src/kernel/protocol/libraryTypes";
import { APP_DATABASES } from "../src/kernel/services/databases";

const root: LibraryRoot = { id: "root1", kind: "fs", path: "C:/clips", name: "clips", addedAt: 1 };
const item = (id: string, over: Partial<LibraryItem> = {}): LibraryItem =>
  ({
    id,
    name: id,
    description: "",
    categories: [],
    tags: [],
    stars: 0,
    color: null,
    size: 10,
    locations: [{ rootId: "root1", relPath: `${id}.mp4` }],
    missing: false,
    addedAt: 1,
    updatedAt: 1,
    ...over,
  }) as LibraryItem;

describe("ids, kinds, names", () => {
  it("the id is br_ + the content fingerprint's head; kinds come from the extension; filenames are sanitized", async () => {
    const hash = await fingerprintBlob(new Blob(["the same bytes"]));
    expect(await fingerprintBlob(new Blob(["the same bytes"]))).toBe(hash); // content-addressed
    expect(buildId(hash)).toMatch(/^br_[0-9a-f]+$/);
    expect(buildId(hash)).toBe(buildId(hash));
    expect(mediaKindOf("shot.MOV")).toBe("video");
    expect(mediaKindOf("frame.png")).toBe("image");
    expect(isVideoFile("a.webm")).toBe(true);
    expect(isMediaFile("notes.txt")).toBe(false);
    expect(sanitizeFilename('a/b:c*"d')).not.toMatch(/[/:*"]/);
  });
});

describe("the search grammar and filters", () => {
  it("@category and #tag come out of the text; filters combine", () => {
    expect(parseQuery("sunset @product #drone beach")).toEqual({ text: "sunset beach", tags: ["drone"], categories: ["product"] });
    const items = [item("a", { tags: ["drone"], stars: 3 }), item("b", { categories: ["product"] }), item("c", { name: "beach sunset" })];
    const base: LibraryFilters = { query: "", mediaKind: "all", showOffline: false, rootId: null, tags: [], categories: [], minStars: 0, colors: [], sort: "added" };
    expect(applyFilters(items, { ...base, query: "#drone" }).map((i) => i.id)).toEqual(["a"]);
    expect(applyFilters(items, { ...base, query: "sunset" }).map((i) => i.id)).toEqual(["c"]);
    expect(applyFilters(items, { ...base, query: "@product" }).map((i) => i.id)).toEqual(["b"]);
  });
});

describe("the manifest contract and the database name", () => {
  it("the sidecar is schema broll-library v1 carrying only the root's items, incl. trim + speed; the database keeps its name on the reset list", () => {
    const edited = item("v", { edit: { inSec: 1, outSec: 4, speed: 2 } });
    const foreign = item("f", { locations: [{ rootId: "other", relPath: "f.mp4" }] });
    const m = toManifest({ v: edited, f: foreign }, root.id, 2000);
    expect(m.schema).toBe("broll-library");
    expect(m.version).toBe(1);
    expect(Object.keys(m.items)).toEqual(["v"]);
    const back = parseManifest(JSON.stringify(m));
    expect(back?.items.v?.edit).toEqual({ inSec: 1, outSec: 4, speed: 2 });
    expect(parseManifest("{}")).toBeNull();
    expect(APP_DATABASES).toContain("broll-library");
  });
});
