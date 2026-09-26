/**
 * Storage roundtrip against fake-indexeddb — proves the adapter contract
 * without a browser. Posters travel as ArrayBuffer records precisely so this
 * works in any structured-clone environment.
 *
 * `broll-canvas` v2: the `canvasMeta` store is written in the SAME transaction
 * as its document, the list reads metas only (a count-based self-heal covers a
 * missing row), a hand-made v1 database is backfilled at the upgrade, and the
 * key-only reads (listKeys / hasKeys / listPosterKeys) never read a value.
 */
import "fake-indexeddb/auto";
import { deleteDB, openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CANVAS_DB_VERSION, IdbStorage } from "../src/storage/storage";
import { SCHEMA_VERSION, type CanvasDoc, type CanvasMeta } from "../src/types";
import { createUrlCache } from "../src/kernel/media/urlCache";
import { createEventHub } from "../src/kernel/events/hub";

const DB = "broll-canvas";

function doc(id: string, name: string, nodes = 1, projectId?: string): CanvasDoc {
  const d: CanvasDoc = {
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    viewport: { x: 10, y: -20, zoom: 0.8 },
    nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i + 1}`, type: "flow.imageGen", position: { x: i, y: 2 }, data: { prompt: "hello" } })),
    edges: [],
    updatedAt: 123,
  };
  if (projectId) d.projectId = projectId;
  return d;
}

/** what the store names a spied IDB call touched (fake-indexeddb's objects carry `name` / `objectStoreNames`) */
type Call = { store: string; method: string };

/** spy every value-reading method on IDBObjectStore; record the store's name per call */
function spyStoreReads(): Call[] {
  const calls: Call[] = [];
  const proto = IDBObjectStore.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const method of ["get", "getAll", "openCursor"]) {
    const orig = proto[method];
    vi.spyOn(proto, method as never).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
      calls.push({ store: this.name, method });
      return orig.apply(this, args);
    } as never);
  }
  return calls;
}

/** record every transaction the connection opens: the store names and the mode */
function spyTransactions(): { stores: string[]; mode: string }[] {
  const txs: { stores: string[]; mode: string }[] = [];
  const proto = IDBDatabase.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const orig = proto.transaction;
  vi.spyOn(proto, "transaction" as never).mockImplementation(function (this: IDBDatabase, names: string | string[], mode?: string) {
    txs.push({ stores: ([] as string[]).concat(names).sort(), mode: mode ?? "readonly" });
    return orig.call(this, names, mode);
  } as never);
  return txs;
}

/** the raw rows of one store, read over a separate connection */
async function rows(store: string): Promise<{ keys: string[]; values: unknown[] }> {
  const d = await openDB(DB, CANVAS_DB_VERSION);
  const keys = (await d.getAllKeys(store)).map(String);
  const values = await d.getAll(store);
  d.close();
  return { keys, values };
}

let open: IdbStorage[] = [];
function storage(): IdbStorage {
  const s = new IdbStorage();
  open.push(s);
  return s;
}

beforeEach(async () => {
  await deleteDB(DB);
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of open) await s.close();
  open = [];
});

describe("IdbStorage", () => {
  it("saves, lists, loads and deletes canvases + index", async () => {
    const s = storage();
    await s.saveCanvas(doc("a", "Canvas A"));
    await s.saveCanvas(doc("b", "Canvas B"));
    await s.setIndex({ order: ["a", "b"], activeId: "b" });

    const metas = await s.listCanvases();
    expect(metas.map((m) => m.id).sort()).toEqual(["a", "b"]);

    const loaded = await s.loadCanvas("a");
    expect(loaded?.name).toBe("Canvas A");
    expect(loaded?.nodes[0].data.prompt).toBe("hello");

    expect(await s.getIndex()).toEqual({ order: ["a", "b"], activeId: "b" });

    await s.deleteCanvas("a");
    expect(await s.loadCanvas("a")).toBeNull();
  });

  it("round-trips poster blobs", async () => {
    const s = storage();
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await s.setPoster("poster:x", new Blob([bytes], { type: "image/jpeg" }));
    const back = await s.getPoster("poster:x");
    expect(back).not.toBeNull();
    expect(back!.type).toBe("image/jpeg");
    expect(new Uint8Array(await back!.arrayBuffer())).toEqual(bytes);
    await s.deletePoster("poster:x");
    expect(await s.getPoster("poster:x")).toBeNull();
  });
});

describe("broll-canvas v2 — the canvasMeta store", () => {
  it("saveCanvas writes the document and its meta in ONE readwrite transaction; the meta carries nodeCount", async () => {
    const s = storage();
    await s.listCanvases(); // open the connection first, so only the save's transaction is counted
    const txs = spyTransactions();
    await s.saveCanvas(doc("a", "Canvas A", 3, "p1"));
    expect(txs).toEqual([{ stores: ["canvasMeta", "canvases"], mode: "readwrite" }]);
    vi.restoreAllMocks();

    const meta = await rows("canvasMeta");
    expect(meta.keys).toEqual(["a"]);
    expect(meta.values).toEqual([{ id: "a", name: "Canvas A", updatedAt: 123, projectId: "p1", nodeCount: 3 } satisfies CanvasMeta]);
    expect((await rows("canvases")).keys).toEqual(["a"]);
  });

  it("a meta never invents a projectId: an unstamped canvas stays unstamped (the project adoption reads it)", async () => {
    const s = storage();
    await s.saveCanvas(doc("a", "Legacy"));
    const [m] = await s.listCanvases();
    expect(m).toEqual({ id: "a", name: "Legacy", updatedAt: 123, nodeCount: 1 });
    expect("projectId" in m).toBe(false);
  });

  it("a re-save updates the meta (rename, node count) in step with the document", async () => {
    const s = storage();
    await s.saveCanvas(doc("a", "Before", 1));
    await s.saveCanvas({ ...doc("a", "After", 5), updatedAt: 999 });
    expect(await s.listCanvases()).toEqual([{ id: "a", name: "After", updatedAt: 999, nodeCount: 5 }]);
  });

  it("deleteCanvas removes the document and its meta in one transaction", async () => {
    const s = storage();
    await s.saveCanvas(doc("a", "A"));
    await s.saveCanvas(doc("b", "B"));
    const txs = spyTransactions();
    await s.deleteCanvas("a");
    expect(txs).toEqual([{ stores: ["canvasMeta", "canvases"], mode: "readwrite" }]);
    vi.restoreAllMocks();
    expect((await rows("canvases")).keys).toEqual(["b"]);
    expect((await rows("canvasMeta")).keys).toEqual(["b"]);
  });

  it("listCanvases reads metas only — never getAll, get or a cursor on 'canvases'", async () => {
    const s = storage();
    for (let i = 0; i < 5; i++) await s.saveCanvas(doc(`c${i}`, `Canvas ${i}`, i + 1, "p"));
    const calls = spyStoreReads();
    const metas = await s.listCanvases();
    expect(metas.map((m) => [m.id, m.nodeCount])).toEqual([["c0", 1], ["c1", 2], ["c2", 3], ["c3", 4], ["c4", 5]]);
    expect(calls.filter((c) => c.store === "canvases")).toEqual([]);
    expect(calls).toEqual([{ store: "canvasMeta", method: "getAll" }]);
  });

  it("upgrades a hand-made v1 database with 3 documents: 3 metas, backfilled by the upgrade (no document read by the list)", async () => {
    const v1 = await openDB(DB, 1, {
      upgrade(d) {
        d.createObjectStore("canvases");
        d.createObjectStore("meta");
        d.createObjectStore("posters");
      },
    });
    await v1.put("canvases", doc("x", "X", 2, "p1"), "x");
    await v1.put("canvases", doc("y", "Y", 0, "p1"), "y");
    await v1.put("canvases", { ...doc("z", "Z", 7), updatedAt: 42 }, "z");
    await v1.put("meta", { order: ["x", "y", "z"], activeId: "y" }, "index");
    await v1.put("posters", { buf: new Uint8Array([9]).buffer, type: "image/jpeg" }, "poster:h:1");
    v1.close();

    const s = storage();
    const calls = spyStoreReads();
    const metas = await s.listCanvases();
    // the list itself read metas only: the documents were read once, by the upgrade's cursor
    expect(calls.filter((c) => c.store === "canvases").map((c) => c.method)).toEqual(["openCursor"]);
    expect(calls.filter((c) => c.store === "canvasMeta").map((c) => c.method)).toEqual(["getAll"]);
    vi.restoreAllMocks();
    expect(metas).toEqual([
      { id: "x", name: "X", updatedAt: 123, projectId: "p1", nodeCount: 2 },
      { id: "y", name: "Y", updatedAt: 123, projectId: "p1", nodeCount: 0 },
      { id: "z", name: "Z", updatedAt: 42, nodeCount: 7 },
    ]);
    // nothing else changed: the documents, the index and the blob store are untouched
    expect((await s.loadCanvas("z"))?.nodes).toHaveLength(7);
    expect(await s.getIndex()).toEqual({ order: ["x", "y", "z"], activeId: "y" });
    expect(await s.getPoster("poster:h:1")).not.toBeNull();
    const d = await openDB(DB);
    expect(d.version).toBe(2);
    expect([...d.objectStoreNames].sort()).toEqual(["canvasMeta", "canvases", "meta", "posters"]);
    d.close();
  });

  it("an upgrade of an empty v1 database lists nothing", async () => {
    const v1 = await openDB(DB, 1, {
      upgrade(d) {
        d.createObjectStore("canvases");
        d.createObjectStore("meta");
        d.createObjectStore("posters");
      },
    });
    v1.close();
    expect(await storage().listCanvases()).toEqual([]);
  });

  it("self-heals through the count check: a missing meta is rebuilt from its document, an orphan meta is dropped", async () => {
    const s = storage();
    await s.saveCanvas(doc("a", "A", 1));
    await s.saveCanvas(doc("b", "B", 2));
    await s.saveCanvas(doc("c", "C", 3));
    // damage the meta store behind the adapter's back
    const raw = await openDB(DB, CANVAS_DB_VERSION);
    await raw.delete("canvasMeta", "b");
    raw.close();

    const calls = spyStoreReads();
    const metas = await s.listCanvases();
    expect(metas.map((m) => [m.id, m.nodeCount])).toEqual([["a", 1], ["b", 2], ["c", 3]]);
    // only the one missing document was read — never a getAll of the documents
    expect(calls.filter((c) => c.store === "canvases")).toEqual([{ store: "canvases", method: "get" }]);
    vi.restoreAllMocks();
    expect((await rows("canvasMeta")).keys).toEqual(["a", "b", "c"]);

    const raw2 = await openDB(DB, CANVAS_DB_VERSION);
    await raw2.put("canvasMeta", { id: "ghost", name: "Ghost", updatedAt: 1, nodeCount: 0 }, "ghost");
    raw2.close();
    expect((await s.listCanvases()).map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect((await rows("canvasMeta")).keys).toEqual(["a", "b", "c"]);
  });
});

describe("the blob store's key-only and batched reads", () => {
  async function seeded(): Promise<IdbStorage> {
    const s = storage();
    const put = (k: string, b: number[]) => s.setPoster(k, new Blob([new Uint8Array(b)], { type: "image/webp" }));
    await put("thumb:poster:h:1", [1]);
    await put("thumb:poster:h:2", [2, 2]);
    await put("poster:h:1", [3, 3, 3]);
    await put("genvid:n7", [4]);
    await put("thumbnail-not-a-thumb", [5]); // shares the letters, not the "thumb:" prefix
    return s;
  }

  it("listKeys(prefix) returns exactly that prefix's keys and reads no values", async () => {
    const s = await seeded();
    const calls = spyStoreReads();
    expect(await s.listKeys("thumb:")).toEqual(["thumb:poster:h:1", "thumb:poster:h:2"]);
    expect(await s.listKeys("genvid:")).toEqual(["genvid:n7"]);
    expect(await s.listKeys("nothing:")).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("listPosterKeys returns every key without reading bytes (getPoster never called)", async () => {
    const s = await seeded();
    const getPoster = vi.spyOn(s, "getPoster");
    const calls = spyStoreReads();
    expect((await s.listPosterKeys()).sort()).toEqual(["genvid:n7", "poster:h:1", "thumb:poster:h:1", "thumb:poster:h:2", "thumbnail-not-a-thumb"]);
    expect(getPoster).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("hasKeys matches key presence in one readonly transaction, reading no values", async () => {
    const s = await seeded();
    const txs = spyTransactions();
    const calls = spyStoreReads();
    expect(await s.hasKeys(["poster:h:1", "poster:h:404", "thumb:poster:h:2", "genvid:n7"])).toEqual([true, false, true, true]);
    expect(txs).toEqual([{ stores: ["posters"], mode: "readonly" }]);
    expect(calls).toEqual([]);
    expect(await s.hasKeys([])).toEqual([]);
  });

  it("getMany keeps the order, answers null for a missing key, and reads in ONE transaction", async () => {
    const s = await seeded();
    const txs = spyTransactions();
    const got = await s.getMany(["poster:h:1", "missing", "thumb:poster:h:2"]);
    expect(txs).toEqual([{ stores: ["posters"], mode: "readonly" }]);
    expect(got.map((b) => b?.size ?? null)).toEqual([3, null, 2]);
    expect(got[0]!.type).toBe("image/webp");
    expect(await s.getMany([])).toEqual([]);
  });
});

describe("urlCache.getMany", () => {
  function make(withMany = true) {
    const blobs = new Map<string, Blob>([
      ["k:a", new Blob(["a"])],
      ["k:b", new Blob(["bb"])],
      ["k:c", new Blob(["ccc"])],
    ]);
    const readBlob = vi.fn(async (k: string) => blobs.get(k) ?? null);
    const readMany = vi.fn(async (keys: readonly string[]) => keys.map((k) => blobs.get(k) ?? null));
    const cache = createUrlCache(withMany ? { readBlob, readMany } : { readBlob }, { hub: createEventHub() });
    return { blobs, readBlob, readMany, cache };
  }

  it("reads the unknown keys in ONE batch, mints one URL per key, keeps order, and counts like get", async () => {
    const { cache, readBlob, readMany } = make();
    const create = vi.spyOn(URL, "createObjectURL");
    const a = await cache.get("k:a"); // a hit for the batch below
    const out = await cache.getMany(["k:b", "k:a", "k:missing", "k:c"]);
    expect(readMany).toHaveBeenCalledTimes(1);
    expect(readMany).toHaveBeenCalledWith(["k:b", "k:missing", "k:c"]);
    expect(readBlob).toHaveBeenCalledTimes(1); // only the single get above
    expect(out[1]).toBe(a);
    expect(out[0]).toMatch(/^blob:/);
    expect(out[2]).toBeNull();
    expect(out[3]).toMatch(/^blob:/);
    expect(new Set(out.filter(Boolean)).size).toBe(3);
    expect(create).toHaveBeenCalledTimes(3); // one mint per present key, ever
    expect(cache.stats()).toMatchObject({ urls: 3, hits: 1, misses: 4 });

    // a second batch is all memory: known URLs and the known-missing key are hits, no read
    expect(await cache.getMany(["k:c", "k:missing", "k:b"])).toEqual([out[3], null, out[0]]);
    expect(readMany).toHaveBeenCalledTimes(1);
    expect(cache.stats()).toMatchObject({ urls: 3, hits: 4, misses: 4 });
    // get agrees with what the batch minted — the never-revoke rule: the same URL for the session
    expect(await cache.get("k:b")).toBe(out[0]);
  });

  it("a key listed twice is read once; a get in flight is joined, not re-read", async () => {
    const { cache, readBlob, readMany } = make();
    const pending = cache.get("k:a");
    const out = await cache.getMany(["k:a", "k:b", "k:b"]);
    expect(readBlob).toHaveBeenCalledTimes(1);
    expect(readMany).toHaveBeenCalledWith(["k:b"]);
    expect(out[0]).toBe(await pending);
    expect(out[1]).toBe(out[2]);
    expect(cache.stats()).toMatchObject({ misses: 2 });
  });

  it("an empty or all-known batch reads nothing", async () => {
    const { cache, readMany } = make();
    expect(await cache.getMany([])).toEqual([]);
    await cache.get("k:a");
    await cache.getMany(["k:a"]);
    expect(readMany).not.toHaveBeenCalled();
  });

  it("without readMany it falls back to one readBlob per unknown key", async () => {
    const { cache, readBlob } = make(false);
    const out = await cache.getMany(["k:a", "k:b"]);
    expect(readBlob).toHaveBeenCalledTimes(2);
    expect(out.every((u) => typeof u === "string")).toBe(true);
  });

  it("a prime that lands while a read is in flight wins — the old bytes never replace it", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const readMany = vi.fn(async (keys: readonly string[]) => {
      await gate;
      return keys.map(() => new Blob(["old"]));
    });
    const cache = createUrlCache({ readBlob: async () => null, readMany }, { hub: createEventHub() });
    const batch = cache.getMany(["k:x"]);
    const fresh = cache.prime("k:x", new Blob(["new bytes"]));
    release();
    expect(await batch).toEqual([fresh]);
    expect(cache.peek("k:x")).toBe(fresh);
    expect(cache.stats().blobBytesEstimate).toBe(9);
  });

  it("the unwired cache throws instead of guessing", async () => {
    const cache = createUrlCache({}, { hub: createEventHub() });
    await expect(cache.getMany(["k:a"])).rejects.toThrow(/not wired/);
  });
});
