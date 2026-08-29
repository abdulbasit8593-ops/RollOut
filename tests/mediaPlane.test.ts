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
