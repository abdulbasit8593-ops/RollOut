/**
 * Phase 5 — the Media Plane. I11 enforced by tests, not vibes: the database
 * registry + kernelDb, the URL cache, the probe cache, video slots, the pool,
 * completeness, boot.
 */
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { APP_DATABASES, closeAllDatabases, deleteAllDatabases, registeredDbClosers } from "../src/kernel/services/databases";
import { closeKernelDb, KERNEL_DB_NAME, KERNEL_DB_VERSION, KERNEL_STORES, openKernelDb, upgradeKernelDb } from "../src/kernel/services/kernelDb";
import { IdbStorage } from "../src/storage/storage";
import { createUrlCache } from "../src/kernel/media/urlCache";
import { createEventHub } from "../src/kernel/events/hub";
import { getPosterUrl, peekPosterUrl, primePosterUrl } from "../src/media/posterUrls";
import { getStorage } from "../src/storage/storage";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("the database registry + kernelDb (P5.2, G5, G13)", () => {
  it("APP_DATABASES names every openDB / deleteDatabase literal under src/ (drift guard)", () => {
    const seen = new Set<string>();
    for (const src of Object.values(SOURCES)) for (const m of src.matchAll(/(?:openDB|deleteDatabase)\(\s*"(broll-[^"]+)"/g)) seen.add(m[1]);
    expect(seen.size).toBeGreaterThanOrEqual(5); // broll-canvas / broll-kernel open through a const, not a literal — asserted below
    for (const n of seen) expect(APP_DATABASES as readonly string[], `${n} is opened in src/ but not listed`).toContain(n);
    expect(APP_DATABASES).toContain("broll-prompts"); // the one the old hand-typed reset list missed
    expect(APP_DATABASES).toContain("broll-kernel");
    expect(APP_DATABASES).toContain("broll-canvas");
  });

  it("the Settings reset has no hand-typed database list any more and goes through deleteAllDatabases", () => {
    const src = SOURCES["/src/docs/SettingsView.tsx"];
    expect(src).not.toMatch(/\["broll-/);
    expect(src).toContain("deleteAllDatabases");
  });

  it("kernelDb: one memoized connection, the probeCache store, close + reopen, an idempotent upgrade", async () => {
    const a = openKernelDb();
    expect(openKernelDb()).toBe(a);
    const db = await a;
    expect(db.name).toBe(KERNEL_DB_NAME);
    expect(db.version).toBe(KERNEL_DB_VERSION);
    expect(db.objectStoreNames.contains(KERNEL_STORES.probeCache)).toBe(true);
    await db.put(KERNEL_STORES.probeCache, { meta: { kind: "video" }, posterKey: "poster:h:x" }, "k1");
    await closeKernelDb();
    const again = await openKernelDb();
    expect(again).not.toBe(db);
    expect(await again.get(KERNEL_STORES.probeCache, "k1")).toEqual({ meta: { kind: "video" }, posterKey: "poster:h:x" });
    const create = vi.fn();
    upgradeKernelDb({ objectStoreNames: { contains: () => true }, createObjectStore: create }, 0);
    expect(create).not.toHaveBeenCalled(); // a store that exists is never re-created (a later version bump keeps old stores)
    upgradeKernelDb({ objectStoreNames: { contains: () => false }, createObjectStore: create }, 0);
    expect(create).toHaveBeenCalledWith("probeCache");
    expect(registeredDbClosers()).toContain("broll-kernel");
  });

  it("the blob store keeps ONE connection per adapter and can release it; a reset closes registered handles first, then deletes", async () => {
    const s = new IdbStorage();
    await s.setPoster("poster:t", new Blob(["x"], { type: "text/plain" }));
    await s.setPoster("poster:u", new Blob(["y"], { type: "text/plain" }));
    expect(await (await s.getPoster("poster:t"))!.text()).toBe("x");
    await s.close();
    expect(await (await s.getPoster("poster:u"))!.text()).toBe("y"); // reopens on demand
    await closeAllDatabases();
    const r = await deleteAllDatabases();
    expect(r.deleted).toEqual(expect.arrayContaining(["broll-canvas", "broll-kernel"]));
    expect(r.blocked).toEqual([]); // the adapter's `blocking` handler let go of its own handle
    expect(await s.getPoster("poster:t")).toBeNull(); // a fresh, empty database
    expect((await openKernelDb()).objectStoreNames.contains("probeCache")).toBe(true); // re-created by the upgrade
  });
});

describe("the URL cache (P5.1, G1/G2) — one object URL per key per session, counted", () => {
  function make() {
    const hub = createEventHub({ guardPayloads: true });
    const minted: Record<string, unknown>[] = [];
    hub.on("media.urlMinted", (e) => minted.push(e.payload as Record<string, unknown>));
    const blobs = new Map<string, Blob>();
    const readBlob = vi.fn(async (key: string) => blobs.get(key) ?? null);
    const cache = createUrlCache({ readBlob }, { hub });
    return { hub, minted, blobs, readBlob, cache };
  }

  it("memoizes: two gets = one store read, one createObjectURL, the same URL; concurrent gets share the in-flight read", async () => {
    const { cache, blobs, readBlob, minted } = make();
    const create = vi.spyOn(URL, "createObjectURL");
    blobs.set("poster:a", new Blob(["aaaa"], { type: "image/jpeg" }));
    const [u1, u2] = await Promise.all([cache.get("poster:a"), cache.get("poster:a")]);
    expect(u1).toMatch(/^blob:/);
    expect(u2).toBe(u1);
    expect(await cache.get("poster:a")).toBe(u1);
    expect(readBlob).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(cache.peek("poster:a")).toBe(u1);
    expect(await cache.get("poster:missing")).toBeNull();
    await Promise.resolve();
    expect(minted).toEqual([{ key: "poster:a", bytes: 4 }]); // media.urlMinted once, bytes not blobs
    expect(cache.stats()).toMatchObject({ urls: 1, blobBytesEstimate: 4, hits: 1, misses: 2 });
    create.mockRestore();
  });

  it("prime skips the store read; replace revokes the orphaned URL; stats count every foreign URL", async () => {
    const { cache, readBlob } = make();
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const first = cache.prime("genimg:x", new Blob(["12345678"]));
    expect(first).toMatch(/^blob:/);
    expect(cache.prime("genimg:x", new Blob(["ignored"]))).toBe(first); // no replace → the first URL stays
    expect(await cache.get("genimg:x")).toBe(first);
    expect(readBlob).not.toHaveBeenCalled();
    const second = cache.prime("genimg:x", new Blob(["new bytes!"]), true);
    expect(second).not.toBe(first);
    expect(revoke).toHaveBeenCalledWith(first); // G2: no orphan
    expect(cache.stats().blobBytesEstimate).toBe(10);
    cache.registerForeign("editor", "blob:foreign-1", 1000);
    cache.registerForeign("editor", "blob:foreign-1", 1000); // idempotent per scope+url
    expect(cache.stats()).toMatchObject({ urls: 1, foreignUrls: 1, blobBytesEstimate: 1010 });
    cache.releaseForeign("editor", "blob:foreign-1");
    expect(revoke).toHaveBeenCalledWith("blob:foreign-1");
    expect(cache.stats()).toMatchObject({ foreignUrls: 0, blobBytesEstimate: 10 });
    revoke.mockRestore();
  });

  it("rule 5, simulated: five tab-switch loops over 50 keys add hits only — urls and misses stay flat", async () => {
    const { cache, blobs } = make();
    for (let i = 0; i < 50; i++) blobs.set(`poster:${i}`, new Blob([`p${i}`]));
    for (let i = 0; i < 50; i++) await cache.get(`poster:${i}`);
    const before = cache.stats();
    expect(before).toMatchObject({ urls: 50, misses: 50 });
    for (let loop = 0; loop < 5; loop++) for (let i = 0; i < 50; i++) await cache.get(`poster:${i}`); // every tile re-mounts on a tab switch
    const after = cache.stats();
    expect(after.urls).toBe(50);
    expect(after.misses).toBe(50);
    expect(after.hits).toBe(before.hits + 250);
  });

  it("the posterUrls shims are wired to the real blob store (fake-indexeddb) and share the singleton", async () => {
    await getStorage().setPoster("poster:shim", new Blob(["shim"], { type: "image/jpeg" }));
    expect(peekPosterUrl("poster:shim")).toBeNull();
    const url = await getPosterUrl("poster:shim");
    expect(url).toMatch(/^blob:/);
    expect(peekPosterUrl("poster:shim")).toBe(url);
    primePosterUrl("poster:primed", new Blob(["x"]));
    expect(peekPosterUrl("poster:primed")).toMatch(/^blob:/);
  });
});
