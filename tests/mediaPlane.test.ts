/**
 * Phase 5 — the Media Plane. I11 enforced by tests, not vibes: the database
 * registry + kernelDb, the URL cache, the probe cache, video slots, the pool,
 * completeness, boot.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_DATABASES, closeAllDatabases, deleteAllDatabases, registeredDbClosers } from "../src/kernel/services/databases";
import { closeKernelDb, KERNEL_DB_NAME, KERNEL_DB_VERSION, KERNEL_STORES, openKernelDb, upgradeKernelDb } from "../src/kernel/services/kernelDb";
import { IdbStorage } from "../src/storage/storage";
import { createUrlCache } from "../src/kernel/media/urlCache";
import { createEventHub } from "../src/kernel/events/hub";
import { acquireVideoSlot, resetVideoSlots, videoSlotStats } from "../src/kernel/media/videoSlots";
import { createMediaService } from "../src/kernel/media/mediaService";
import { canonicalPath, contentPosterKey, createProbeCache, hashString, probeCache, probeCacheKey, type ProbeCacheRecord } from "../src/kernel/media/probeCache";
import { configureProbe, ingestFiles, initApp, probeDeps } from "../src/state/controller";
import { useTerminal, termLog } from "../src/plugins/terminal/store";
import { useApp } from "../src/state/appStore";
import { completenessIndex, completenessOf, markComplete, parseIndex, serializeIndex } from "../src/docs/completeness";
import { handleOf, isMediaReady, isReadyVideo, poolIds, readyVideoPool } from "../src/kernel/media/pool";
import { armNodeOutcomeSink } from "../src/state/nodeOutcomeSink";
import { configureNodeOutcomeSink } from "../src/kernel/runs/nodeOutcome";
import { canvasStore } from "../src/state/canvasStore";
import { eventHub } from "../src/kernel/events/hub";
import { runRegistry } from "../src/kernel/runs/runRegistry";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";
import { getPosterUrl, peekPosterUrl, primePosterUrl } from "../src/media/posterUrls";
import { getStorage } from "../src/storage/storage";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// spies never outlive their test (a failing assertion must not cascade)
afterEach(() => vi.restoreAllMocks());

// The spec gate also names "handleId stability" — that lives with the protocol: tests/protocol.test.ts ("handleId is stable ...").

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
    // a key whose bytes are gone is remembered as missing: repeated reads (every tab switch) cost ONE store read, not one each
    await cache.get("poster:gone");
    await cache.get("poster:gone");
    expect(cache.stats().misses).toBe(51);
    blobs.set("poster:gone", new Blob(["late"]));
    cache.prime("poster:gone", new Blob(["late"])); // a prime clears the negative entry
    expect(cache.peek("poster:gone")).toMatch(/^blob:/);
  });

  it("replace tells mounted consumers: media.urlReplaced carries the key, and a prime clears an in-flight read", async () => {
    const { cache, blobs, hub } = make();
    const replaced: unknown[] = [];
    hub.on("media.urlReplaced", (e) => replaced.push(e.payload));
    blobs.set("libmedia:x", new Blob(["v1"]));
    const first = await cache.get("libmedia:x");
    cache.prime("libmedia:x", new Blob(["v2"]), true);
    await Promise.resolve();
    expect(replaced).toEqual([{ key: "libmedia:x" }]);
    expect(cache.peek("libmedia:x")).not.toBe(first);
    cache.prime("libmedia:y", new Blob(["fresh"])); // a first prime replaces nothing → no event
    await Promise.resolve();
    expect(replaced).toHaveLength(1);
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

describe("video slots + MediaService (P5.1, G7, G12)", () => {
  it("every mounted <video> is counted; release is idempotent; peak is remembered per session", () => {
    resetVideoSlots();
    const a = acquireVideoSlot("canvas.hover");
    const b = acquireVideoSlot("probe");
    const c = acquireVideoSlot("probe");
    expect(videoSlotStats()).toEqual({ active: 3, peak: 3, bySurface: { "canvas.hover": 1, probe: 2 } });
    b();
    b(); // a double release never goes negative
    expect(videoSlotStats()).toEqual({ active: 2, peak: 3, bySurface: { "canvas.hover": 1, probe: 1 } });
    a();
    c();
    expect(videoSlotStats()).toEqual({ active: 0, peak: 3, bySurface: {} });
  });

  it("url / posterUrl / meta by handle kind; stats merge the cache, the probe source and the slots", async () => {
    resetVideoSlots();
    const blobs = new Map<string, Blob>([
      ["genvid:n1", new Blob(["clip"])],
      ["poster:genvid:n1", new Blob(["poster"])],
      ["poster:h:abc", new Blob(["file-poster"])],
    ]);
    const cache = createUrlCache({ readBlob: async (k) => blobs.get(k) ?? null }, { hub: createEventHub() });
    const fileUrl = vi.fn((p: string) => `asset://${p}`);
    const probe = { meta: vi.fn(async (h: { src: string }) => (h.src === "file" ? { kind: "video" as const, posterKey: "poster:h:abc", width: 10, height: 10 } : null)), stats: () => ({ hits: 2, misses: 1 }) };
    const svc = createMediaService({ urlCache: cache, fileUrl, probe });
    expect(await svc.url({ src: "blob", key: "genvid:n1" })).toMatch(/^blob:/);
    expect(await svc.url({ src: "file", path: "C:/x.mp4" })).toBe("asset://C:/x.mp4");
    expect(await svc.url({ src: "ephemeral", url: "blob:session-1" })).toBe("blob:session-1");
    expect(await svc.url({ src: "blob", key: "gone" })).toBeNull();
    expect(await svc.posterUrl({ src: "blob", key: "poster:genvid:n1" })).toBe(cache.peek("poster:genvid:n1"));
    expect(await svc.posterUrl({ src: "blob", key: "genvid:n1" })).toBe(cache.peek("poster:genvid:n1")); // the nested convention
    expect(await svc.posterUrl({ src: "file", path: "C:/x.mp4" })).toBe(cache.peek("poster:h:abc")); // via the probe cache
    expect(await svc.posterUrl({ src: "ephemeral", url: "blob:s" })).toBeNull();
    expect(await svc.meta({ src: "file", path: "C:/x.mp4" })).toMatchObject({ kind: "video", posterKey: "poster:h:abc" });
    const rel = acquireVideoSlot("canvas.fullscreen");
    expect(svc.stats()).toMatchObject({ urls: 3, probeCacheHits: 2, probeCacheMisses: 1, urlCacheMisses: 4, activeVideoSlots: 1, peakVideoSlots: 1, foreignUrls: 0 });
    rel();
    expect(svc.stats().activeVideoSlots).toBe(0);
    expect(fileUrl).toHaveBeenCalledWith("C:/x.mp4");
  });

  it("rule 6 in the source: the live <video> sites and the offscreen creators report a slot; the canvas mounts no Library editor (FP1-2: MediaView yields instead; FP1-6: the editor is gone)", () => {
    // F2a / F2b: the media card's and the result cards' hover <video> is CardMedia's (the card media layer every card on the shell shows its media through);
    // media S10: the Studio's Media pane, the Library grid and the Documents clip card play their hover clip through the same layer, each in its OWN slot
    const files = ["/src/media/card/CardMedia.tsx", "/src/media/Fullscreen.tsx", "/src/media/MediaView.tsx"]; // three sites in three files (FP1-2 added MediaView; FP1-6 deleted the Library editor — its preview pane IS MediaView)
    for (const f of files) expect(SOURCES[f], f).toContain("useVideoSlot(");
    const surfaces: [string, string][] = [["/src/plugins/studio/mediaPane/MediaPane.tsx", "studio.hover"], ["/src/plugins/library/LibraryView.tsx", "library.hover"], ["/src/docs/DocsView.tsx", "docs.card"]];
    for (const [f, slot] of surfaces) {
      expect(SOURCES[f], f).toContain(`surface="${slot}"`);
      const body = SOURCES[f].replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1"); // comments may name a <video>
      expect(body, f).not.toMatch(/useVideoSlot\(|<video\b/);
    }
    expect(SOURCES["/src/plugins/library/ItemPreview.tsx"]).toContain("<MediaView"); // the pane shows media through the one preview box, never its own <video>
    for (const f of ["/src/media/probe.ts", "/src/plugins/library/exporter.ts", "/src/plugins/studio/timeline/Preview.tsx", "/src/plugins/studio/timeline/capture.ts"]) expect(SOURCES[f], f).toContain("acquireVideoSlot("); // FP2-4: the timeline preview (up to two decoders during a transition — the I17 amendment) and the freeze-frame capture
    // FP1-2: the canvas shell mounts NO Library editor any more (the Inspector's MediaView shows the selection); the Library tab and the Documents embed mount their own <Editor />
    expect(SOURCES["/src/BrollCanvasApp.tsx"]).not.toContain("<LibraryEditor");
    // the one-decoder courtesy: the Inspector's box holds its slot only while it really shows a <video>, and drops it when told to yield
    expect(SOURCES["/src/media/MediaView.tsx"]).toMatch(/useVideoSlot\(p\.surface,\s*showVideo\)/);
    expect(SOURCES["/src/media/MediaView.tsx"]).toMatch(/!p\.yieldSlot/);
    expect(SOURCES["/src/inspector/InspectorPanel.tsx"]).toMatch(/yieldSlot=\{fullscreen \|\| !onCanvas\}/); // and to a hidden canvas — the panel behind the Library tab must not keep decoding + driving the playhead (review round); NOT to a hover preview — that restarted the clip on every card the mouse crossed; FP1-6 dropped the Library-editor clause (no editor)
    // the scratch caches are counted, and the screenshot cache is bounded (FP1-6: the editor's same-origin scrubbing copy is gone with the editor)
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"]).not.toContain('registerForeign("library.editor"');
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"]).toContain('releaseForeign("library.screenshot"');
    expect(SOURCES["/src/platform/platform.ts"]).toContain('registerForeign("platform.drop"');
    expect(SOURCES["/src/plugins/library/libraryFs.ts"]).toContain('registerForeign("library.browserFile"');
  });
});

describe("the probe cache (P5.2, G3/G4) — a re-drop never touches a decoder", () => {
  // a probe settles through the one terminal writer (S5); initApp arms its app sink in the app
  beforeEach(() => armNodeOutcomeSink());
  afterEach(() => configureNodeOutcomeSink(null));

  it("keys: one spelling per file (slashes, drive letter); size or mtime changes the key; the hash is stable", () => {
    expect(canonicalPath("C:\\Clips\\a.mp4")).toBe("c:/Clips/a.mp4");
    expect(canonicalPath("/home/x/a.mp4")).toBe("/home/x/a.mp4");
    expect(probeCacheKey("C:\\Clips\\a.mp4", 10, 20)).toBe(probeCacheKey("c:/Clips/a.mp4", 10, 20));
    expect(probeCacheKey("c:/Clips/a.mp4", 10, 20)).not.toBe(probeCacheKey("c:/Clips/a.mp4", 11, 20));
    expect(probeCacheKey("c:/Clips/a.mp4", 10, 20)).not.toBe(probeCacheKey("c:/Clips/a.mp4", 10, 21));
    expect(hashString("hello")).toBe(hashString("hello"));
    expect(hashString("hello")).toMatch(/^[0-9a-f]{16}$/);
    expect(contentPosterKey("abc")).toBe("poster:h:abc");
  });

  it("lookup misses count, remember stores, a hit counts + emits media.probeCached, meta(fileHandle) answers this session", async () => {
    const hub = createEventHub({ guardPayloads: true });
    const cached: Record<string, unknown>[] = [];
    hub.on("media.probeCached", (e) => cached.push(e.payload as Record<string, unknown>));
    const mem = new Map<string, ProbeCacheRecord>();
    const paths = new Map<string, string>();
    const store = {
      get: async (k: string) => mem.get(k),
      put: async (k: string, r: ProbeCacheRecord) => void mem.set(k, r),
      delete: async (k: string) => void mem.delete(k),
      getPath: async (path: string) => paths.get(path),
      putPath: async (path: string, key: string) => void paths.set(path, key),
    };
    const cachedCtx: unknown[] = [];
    hub.on("media.probeCached", (e) => cachedCtx.push(e.ctx));
    const pc = createProbeCache({ store, hub, now: () => 5 });
    expect(await pc.lookup("c:/a.mp4", 1, 2)).toBeNull();
    expect(pc.stats()).toEqual({ hits: 0, misses: 1 });
    const key = await pc.remember("c:/a.mp4", 1, 2, { meta: { kind: "video", width: 4, height: 3, posterKey: "poster:h:k" }, posterKey: "poster:h:k" });
    expect(mem.get(key)?.cachedAt).toBe(5);
    const hit = await pc.lookup("C:\\a.mp4", 1, 2, { nodeId: "n1" });
    expect(hit).toMatchObject({ cacheKey: key, posterKey: "poster:h:k", meta: { kind: "video", width: 4, height: 3 } });
    expect(pc.stats()).toEqual({ hits: 1, misses: 1 });
    await Promise.resolve();
    expect(cached).toEqual([{ cacheKey: key, posterKey: "poster:h:k", nodeId: "n1" }]);
    expect(cachedCtx).toEqual([{ nodeId: "n1" }]); // the correlation ctx rides along
    expect(await pc.meta({ src: "file", path: "c:/a.mp4" })).toMatchObject({ kind: "video", width: 4 });
    expect(await pc.meta({ src: "file", path: "c:/other.mp4" })).toBeNull();
    expect(await pc.meta({ src: "blob", key: "x" })).toBeNull();
    // a NEW cache over the same store (a new session) still answers by path — the index is persisted
    const fresh = createProbeCache({ store, hub });
    expect(await fresh.meta({ src: "file", path: "C:\\a.mp4" })).toMatchObject({ kind: "video", width: 4 });
    await fresh.forget(key);
    expect(await fresh.lookup("c:/a.mp4", 1, 2)).toBeNull(); // forgotten → probes again
    expect(await fresh.meta({ src: "file", path: "c:/a.mp4" })).toBeNull();
  });

  it("end to end: the first drop probes N files; dropping the same files again probes NOTHING, shares the content-keyed posters, and every card is ready (isMediaReady: needsProbe deleted by the settle)", async () => {
    const doc: CanvasDoc = { schemaVersion: SCHEMA_VERSION, id: "c-probe", name: "p", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
    canvasStore.getState().loadDoc(doc);
    runRegistry.reset();
    probeCache.reset();
    const probe = vi.fn(async (_src: string, kind: "video" | "image" | "audio") => ({ durationSec: kind === "video" ? 3 : undefined, width: 640, height: 360, poster: new Blob(["jpeg"], { type: "image/jpeg" }), avgColor: "rgb(1, 2, 3)" }));
    const stat = vi.fn(async () => null);
    const before = { ...probeDeps };
    configureProbe({ probe, stat });
    const probed: Record<string, unknown>[] = [];
    const off = eventHub.on("ingest.probed", (e) => probed.push(e.payload as Record<string, unknown>));
    try {
      const files = [1, 2, 3].map((i) => ({ path: `C:/clips/v${i}.mp4`, name: `v${i}.mp4`, ephemeral: false, size: 1000 + i, lastModified: 1_700_000_000_000 }));
      ingestFiles(files, { x: 0, y: 0 });
      const ready = () => canvasStore.getState().nodes.filter((n) => n.type === "asset" && isMediaReady(n));
      await vi.waitFor(() => expect(ready()).toHaveLength(3), { timeout: 5000 });
      expect(probe).toHaveBeenCalledTimes(3);
      expect(stat).not.toHaveBeenCalled(); // the drop already knew size + mtime
      const firstKeys = ready().map((n) => (n.data as { posterKey: string }).posterKey);
      for (const k of firstKeys) expect(k).toMatch(/^poster:h:[0-9a-f]{16}$/);
      expect(new Set(firstKeys).size).toBe(3);
      expect(probeCache.stats()).toEqual({ hits: 0, misses: 3 });
      await vi.waitFor(() => expect(probed.filter((p) => p.cached === false)).toHaveLength(3), { timeout: 5000 });

      // the same folder, dropped again (new node ids)
      ingestFiles(files, { x: 500, y: 0 });
      await vi.waitFor(() => expect(ready()).toHaveLength(6), { timeout: 5000 });
      expect(probe).toHaveBeenCalledTimes(3); // NOT called again: no decoder work on a re-drop
      expect(probeCache.stats()).toEqual({ hits: 3, misses: 3 });
      const secondKeys = ready().slice(3).map((n) => (n.data as { posterKey: string }).posterKey);
      expect(new Set(secondKeys)).toEqual(new Set(firstKeys)); // shared, content-keyed posters (G3)
      const card = ready()[5].data as { durationSec?: number; width?: number; avgColor?: string };
      expect(card).toMatchObject({ durationSec: 3, width: 640, avgColor: "rgb(1, 2, 3)" });
      await vi.waitFor(() => expect(probed.filter((p) => p.cached === true)).toHaveLength(3), { timeout: 5000 });
      expect(await getStorage().getPoster(firstKeys[0])).not.toBeNull(); // one poster record for both nodes
      // ephemeral (browser session) drops never cache — in the REAL shape the browser hands over (size + lastModified present)
      ingestFiles([{ path: "blob:session-1", name: "s.mp4", ephemeral: true, size: 1234, lastModified: 1_700_000_000_000 }], { x: 900, y: 0 });
      await vi.waitFor(() => expect(ready()).toHaveLength(7), { timeout: 5000 });
      expect(probe).toHaveBeenCalledTimes(4);
      expect((ready()[6].data as { posterKey: string }).posterKey).toBe(`poster:${ready()[6].id}`); // per-node key, no cache row
      expect(probeCache.stats()).toEqual({ hits: 3, misses: 3 }); // the session drop added NO lookup
      expect(termLog.entries().filter((e) => e.tag === "ingest" && /cache hit/.test(e.text))).toHaveLength(3);
    } finally {
      configureProbe(before);
      off();
      runRegistry.reset();
    }
  });

  it("Tauri drops: the probe job stats the path once per drop, keys the cache from it, and hits on the re-drop; stat → null falls back to a per-node poster", async () => {
    canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-stat", name: "s", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
    runRegistry.reset();
    probeCache.reset();
    const probe = vi.fn(async () => ({ durationSec: 2, width: 320, height: 180, poster: new Blob(["jpeg"], { type: "image/jpeg" }), avgColor: "rgb(0, 0, 0)" }));
    const stat = vi.fn(async (path: string) => (path.endsWith("nostat.mp4") ? null : { size: 4242, lastModified: 1_700_000_000_000 }));
    const before = { ...probeDeps };
    configureProbe({ probe, stat });
    try {
      const ready = () => canvasStore.getState().nodes.filter((n) => n.type === "asset" && isMediaReady(n));
      ingestFiles([{ path: "C:/clips/tauri.mp4", name: "tauri.mp4", ephemeral: false }], { x: 0, y: 0 });
      await vi.waitFor(() => expect(ready()).toHaveLength(1), { timeout: 5000 });
      expect(stat).toHaveBeenCalledTimes(1);
      expect((ready()[0].data as { posterKey: string }).posterKey).toBe(contentPosterKey(probeCacheKey("C:/clips/tauri.mp4", 4242, 1_700_000_000_000)));
      ingestFiles([{ path: "C:/clips/tauri.mp4", name: "tauri.mp4", ephemeral: false }], { x: 400, y: 0 });
      await vi.waitFor(() => expect(ready()).toHaveLength(2), { timeout: 5000 });
      expect(probe).toHaveBeenCalledTimes(1); // a hit: no decoder
      expect(stat).toHaveBeenCalledTimes(2); // one stat IPC per drop is the price of the key (documented)
      expect(probeCache.stats()).toEqual({ hits: 1, misses: 1 });
      ingestFiles([{ path: "C:/clips/nostat.mp4", name: "nostat.mp4", ephemeral: false }], { x: 800, y: 0 });
      await vi.waitFor(() => expect(ready()).toHaveLength(3), { timeout: 5000 });
      expect(probe).toHaveBeenCalledTimes(2);
      expect((ready()[2].data as { posterKey: string }).posterKey).toBe(`poster:${ready()[2].id}`); // no identity → no cache, per-node poster
    } finally {
      configureProbe(before);
      runRegistry.reset();
    }
  });

  it("two nodes of ONE file dropped together share one decode and one poster record (a concurrent double miss)", async () => {
    canvasStore.getState().loadDoc({ schemaVersion: SCHEMA_VERSION, id: "c-dup", name: "d", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
    runRegistry.reset();
    probeCache.reset();
    const probe = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20)); // slow enough for the second job to find the first in flight
      return { durationSec: 1, width: 100, height: 100, poster: new Blob(["p"], { type: "image/jpeg" }), avgColor: "rgb(9, 9, 9)" };
    });
    const before = { ...probeDeps };
    configureProbe({ probe, stat: async () => null });
    const setPoster = vi.spyOn(getStorage(), "setPoster");
    try {
      const dup = [1, 2].map(() => ({ path: "C:/clips/same.mp4", name: "same.mp4", ephemeral: false, size: 9, lastModified: 1 }));
      ingestFiles(dup, { x: 0, y: 0 });
      const ready = () => canvasStore.getState().nodes.filter((n) => n.type === "asset" && isMediaReady(n));
      await vi.waitFor(() => expect(ready()).toHaveLength(2), { timeout: 5000 });
      const [k1, k2] = ready().map((n) => (n.data as { posterKey: string }).posterKey);
      expect(k1).toBe(k2);
      expect(probe).toHaveBeenCalledTimes(1); // the second job joined the first
      expect(setPoster.mock.calls.filter((c) => c[0] === k1)).toHaveLength(1);
      expect(termLog.entries().some((e) => e.tag === "ingest" && /shared an in-flight probe/.test(e.text))).toBe(true);
    } finally {
      configureProbe(before);
      runRegistry.reset();
    }
  });
});

describe("Library ← Canvas passes references; one identity for one clip (P5.4.1, G8)", () => {
  it("both doors yield ONE item that points at the canvas keys — no libmedia/libposter copy, one location, both nodes stamped", async () => {
    const doc: CanvasDoc = { schemaVersion: SCHEMA_VERSION, id: "c-lib", name: "Lib canvas", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
    canvasStore.getState().loadDoc(doc);
    await getStorage().setPoster("genvid:v1", new Blob(["clip bytes v1 — the same bytes twice"], { type: "video/webm" }));
    await getStorage().setPoster("poster:genvid:v1", new Blob(["poster"], { type: "image/jpeg" }));
    const { useLibrary } = await import("../src/plugins/library/libraryStore");
    await useLibrary.getState().init();
    const { sendToLibrary } = await import("../src/plugins/library/canvasBridge");
    const { librarifyNode } = await import("../src/plugins/library/librarify"); // FP1-2: the double-click no longer opens an editor — the librarify body stays as the Inspector's Send-to-Library door for images
    const take = (id: string) => ({
      id,
      type: "genVideo",
      position: { x: 0, y: 0 },
      data: { blobKey: "genvid:v1", posterKey: "poster:genvid:v1", name: "take", genId: "g", batchId: "b", prompt: "", picked: false, seq: 1, durationSec: 4, width: 720, height: 1280 },
    });
    const a = take("gv_a");
    const b = take("gv_b"); // a duplicate card of the same bytes
    canvasStore.getState().mutate((d) => ({ nodes: [...d.nodes, a, b] as typeof d.nodes, edges: d.edges }), { snapshot: false });
    const node = (id: string) => canvasStore.getState().nodes.find((n) => n.id === id)!;
    await librarifyNode(node("gv_a")); // door 1: the Inspector's Send to Library (was: the double-click editor)
    await sendToLibrary("gv_b"); // door 2: Send to Library
    const items = Object.values(useLibrary.getState().items).filter((i) => i.mediaBlobKey === "genvid:v1");
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item.id).toMatch(/^br_[0-9a-f]{16}$/);
    expect(item.id).not.toMatch(/^br_c/); // the fingerprint, not the identity hash
    expect(item.posterKey).toBe("poster:genvid:v1");
    expect(item.locations).toHaveLength(1); // both doors name the clip by its blob key
    expect(await getStorage().getPoster(`libmedia:${item.id}`)).toBeNull(); // no copy
    expect(await getStorage().getPoster(`libposter:${item.id}`)).toBeNull();
    expect((node("gv_a").data as { libraryItemId?: string }).libraryItemId).toBe(item.id);
    expect((node("gv_b").data as { libraryItemId?: string }).libraryItemId).toBe(item.id);
  });
});

describe("boot (P5.4.4, G9) — the slice stores initialise once, awaited, traced, with zero media reads", () => {
  it("init() memoizes its in-flight promise (StrictMode, bridges and boot all join the same load)", async () => {
    const { usePrompts } = await import("../src/plugins/prompts/store");
    const { useDocs } = await import("../src/docs/docsStore");
    const { useLibrary } = await import("../src/plugins/library/libraryStore");
    const p1 = usePrompts.getState().init();
    const p2 = usePrompts.getState().init();
    expect(p1).toBe(p2);
    const d1 = useDocs.getState().init();
    expect(useDocs.getState().init()).toBe(d1);
    expect(useLibrary.getState().init()).toBe(useLibrary.getState().init());
    await Promise.all([p1, d1]);
    expect(usePrompts.getState().ready).toBe(true);
    expect(useDocs.getState().ready).toBe(true);
  });

  it("initApp (a real reload): the three stores load again, each step is traced, a blob-backed library item is loaded, and NO clip is read", async () => {
    const { useLibrary, _resetInitForTests: resetLib } = await import("../src/plugins/library/libraryStore");
    const { useDocs, _resetInitForTests: resetDocs } = await import("../src/docs/docsStore");
    const { usePrompts, _resetInitForTests: resetPrompts } = await import("../src/plugins/prompts/store");
    // seed a blob-backed item (the exact shape whose boot warm-up Phase 5 removed)
    await useLibrary.getState().init();
    await getStorage().setPoster("genvid:boot", new Blob(["clip"], { type: "video/webm" }));
    const id = await useLibrary.getState().ingestExternal(
      { hash: "b".repeat(64), size: 4, name: "boot clip", relKey: "genvid:boot", mediaBlobKey: "genvid:boot", posterKey: "poster:genvid:boot" },
      { canvasId: "c-boot", canvasName: "Boot" },
    );
    // "reload": forget the memoized loads and the in-memory state
    resetLib();
    resetDocs();
    resetPrompts();
    useLibrary.setState({ ready: false, items: {}, roots: [] });
    useDocs.setState({ ready: false });
    usePrompts.setState({ ready: false });
    useTerminal.getState().clear();
    const reads = vi.spyOn(getStorage(), "getPoster");
    // FP1-6: the Library is a plugin, activated BEFORE initApp in the app's boot; its activation fills the seam the boot step reads
    const { setLibraryAccess } = await import("../src/state/libraryAccess");
    setLibraryAccess({ store: useLibrary, useItemSrc: () => null, EmbedView: null, takeScreenshot: async () => {}, itemHandle: () => null });
    await initApp();
    expect(useApp.getState().ready).toBe(true);
    expect(useLibrary.getState().items[id]?.mediaBlobKey).toBe("genvid:boot"); // it really loaded
    expect(useDocs.getState().ready).toBe(true);
    expect(usePrompts.getState().ready).toBe(true);
    const boot = termLog.entries().filter((e) => e.tag === "boot" && e.level === "info").map((e) => e.text);
    for (const step of ["projects", "library", "docs", "prompts"]) expect(boot.some((t) => t.startsWith(`${step} ready in`)), step).toBe(true);
    expect(boot.at(-1)).toMatch(/^app ready in \d+ ms/);
    expect(reads.mock.calls.map((c) => c[0])).toEqual([]); // boot read ZERO clips
  });

  it("a store that fails to load does not brick boot: the app becomes ready, the failure is a boot error line, and the init is retryable", async () => {
    const { useDocs, _resetInitForTests: resetDocs } = await import("../src/docs/docsStore");
    resetDocs();
    useDocs.setState({ ready: false });
    const boom = vi.spyOn(useDocs.getState(), "init").mockRejectedValueOnce(new Error("idb dead"));
    useTerminal.getState().clear();
    await initApp();
    expect(useApp.getState().ready).toBe(true);
    const errors = termLog.entries().filter((e) => e.tag === "boot" && e.level === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].text).toContain("idb dead");
    boom.mockRestore();
    await useDocs.getState().init(); // the real init runs now — the failed one was not memoized
    expect(useDocs.getState().ready).toBe(true);
  });

  it("the eager warm-ups are gone from the init bodies; nothing probes at boot; blob-backed items resolve through useItemSrc", () => {
    const libInit = SOURCES["/src/plugins/library/libraryStore.ts"].split("init: () =>")[1].split("probeMissing:")[0];
    expect(libInit).not.toContain("getPosterUrl");
    expect(libInit).not.toContain("queueProbes()"); // the Library probes when its tab mounts, never at boot
    expect(SOURCES["/src/plugins/prompts/store.ts"]).not.toContain("getPosterUrl");
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"].match(/useItemSrc\(/g)?.length).toBeGreaterThanOrEqual(2); // hover card, image thumb (FP1-6: the editor's use moved to the preview pane)
    expect(SOURCES["/src/plugins/library/ItemPreview.tsx"]).toContain("useItemSrc(");
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"]).toContain("probeMissing()");
    expect(SOURCES["/src/docs/DocsView.tsx"]).toContain("useItemSrc(");
    expect(SOURCES["/src/state/controller.ts"]).toContain('bootStep("library", () => libraryAccess().store.getState().init())'); // FP1-6: through the seam
  });
});

describe("documents completeness — a pure, rev-keyed index (P5.4.2, G10)", () => {
  const gen = (id: string, stamp: Record<string, string>, type = "flow.videoGen") => ({ id, type, data: { ...stamp } });
  const take = (id: string, genId: string, flags: Record<string, boolean> = {}) => ({ id, type: "genVideo", data: { genId, ...flags } });

  it("done = a take of the stamped generator is picked; liked likewise; unstamped generators and their takes are ignored", () => {
    const nodes = [
      gen("g1", { lineId: "L1" }),
      gen("g2", { markId: "M1" }, "flow.imageGen"),
      gen("g3", {}),
      take("t1", "g1"),
      take("t2", "g1", { picked: true }),
      take("t3", "g2", { liked: true }),
      take("t4", "g3", { picked: true }),
      { id: "a1", type: "asset", data: {} },
    ];
    const index = completenessIndex(nodes);
    expect([...index.entries()]).toEqual([
      ["L1", { done: true, liked: false }],
      ["M1", { done: false, liked: true }],
    ]);
    expect(markComplete(index, "M1", false)).toBe(false);
    expect(markComplete(index, "M1", true)).toBe(true); // the document assigned a clip
    expect(markComplete(index, "L1", false)).toBe(true);
    expect(markComplete(index, "nope", false)).toBe(false);
    expect(parseIndex(serializeIndex(index))).toEqual(index);
    expect(parseIndex("")).toEqual(new Map());
  });

  it("completenessOf folds once per nodes array and never serves another canvas's dots (loadDoc resets rev to 0 — review M2)", () => {
    const nodesA = [gen("g1", { lineId: "L1" }), take("t1", "g1", { picked: true })];
    const a = completenessOf(nodesA);
    expect(completenessOf(nodesA)).toBe(a); // same array → the memo answers
    expect(a).toBe("L1:10");
    const nodesB = [gen("g9", { lineId: "L9" }), take("t9", "g9")]; // another canvas at the same "rev"
    expect(completenessOf(nodesB)).toBe("L9:00");
    expect(completenessOf([])).toBe("");
  });
});

describe("the Studio pool (P5.4.3, G11) — one kernel selector, ids-only events", () => {
  it("readyVideoPool: ready genVideo + ready video assets (piled ones too); images, in-flight cards and sourceless cards are out; handles by source", () => {
    const nodes = [
      { id: "v1", type: "genVideo", data: { blobKey: "genvid:v1", posterKey: "poster:genvid:v1", durationSec: 4, width: 720, height: 1280, avgColor: "#123" } },
      { id: "v2", type: "genVideo", data: {} }, // still generating: no bytes yet
      { id: "a1", type: "asset", data: { kind: "video", path: "C:/clips/a.mp4", posterKey: "poster:h:x" } },
      { id: "a2", type: "asset", data: { kind: "video", path: "blob:session-1", ephemeral: true, stacked: true } },
      { id: "a3", type: "asset", data: { kind: "video", path: "", blobKey: "libmedia:br_1" } },
      { id: "a4", type: "asset", data: { kind: "image", path: "C:/pic.png" } },
      { id: "a5", type: "asset", data: { needsProbe: true, kind: "video", path: "C:/x.mp4" } },
      { id: "a6", type: "asset", data: { kind: "video" } },
    ];
    expect(nodes.filter(isReadyVideo).map((n) => n.id)).toEqual(["v1", "a1", "a2", "a3"]); // a6 names no bytes: not ready (isMediaReady — a handle, metadata read, not broken)
    const pool = readyVideoPool(nodes);
    expect(pool.map((e) => e.nodeId)).toEqual(["v1", "a1", "a2", "a3", "a4"]); // a6 names no source; a4 (an image) rides the pool since 2026-09-18
    expect(pool[4].meta.kind).toBe("image");
    expect(pool[0]).toEqual({ nodeId: "v1", nodeType: "genVideo", name: "v1", handle: { src: "blob", key: "genvid:v1" }, meta: { kind: "video", durationSec: 4, width: 720, height: 1280, avgColor: "#123", posterKey: "poster:genvid:v1" } }); // name falls back to the id (Phase 9: PoolEntry carries nodeType + name)
    expect(pool[1].handle).toEqual({ src: "file", path: "C:/clips/a.mp4" });
    expect(pool[2].handle).toEqual({ src: "ephemeral", url: "blob:session-1" }); // a piled card is still media
    expect(pool[3].handle).toEqual({ src: "blob", key: "libmedia:br_1" }); // blob-backed asset with path ""
    expect(handleOf({})).toBeNull();
    expect(poolIds(nodes)).toEqual(["a1", "a2", "a3", "a4", "v1"]); // exactly the pool's ids (a sourceless card is not in the pool)
  });

  it("studio.poolChanged fires (ids only, throttled) when the live canvas pool changes, and only then", async () => {
    const got: Record<string, unknown>[] = [];
    const off = eventHub.on("studio.poolChanged", (e) => got.push(e.payload as Record<string, unknown>));
    const doc: CanvasDoc = { schemaVersion: SCHEMA_VERSION, id: "c-pool", name: "pool", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 };
    canvasStore.getState().loadDoc(doc);
    eventHub.flushThrottled();
    await Promise.resolve();
    got.length = 0;
    const v = { id: "pv1", type: "genVideo", position: { x: 0, y: 0 }, data: { blobKey: "genvid:pv1", genId: "g", batchId: "b", prompt: "", picked: false, seq: 1 } };
    canvasStore.getState().mutate((d) => ({ nodes: [...d.nodes, v] as typeof d.nodes, edges: d.edges }), { snapshot: false });
    canvasStore.getState().updateNodeData("pv1", { picked: true }); // data change, same pool → coalesced, no second event
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got).toEqual([{ canvasId: "c-pool", nodeIds: ["pv1"] }]);
    canvasStore.getState().updateNodeData("pv1", { unreadable: true }); // leaves the pool
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.at(-1)).toEqual({ canvasId: "c-pool", nodeIds: [] });
    // switching to a canvas whose pool is EMPTY still announces (a consumer must not keep the previous canvas's ids)
    canvasStore.getState().updateNodeData("pv1", { unreadable: false });
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.at(-1)).toEqual({ canvasId: "c-pool", nodeIds: ["pv1"] });
    canvasStore.getState().loadDoc({ ...doc, id: "c-pool-empty", nodes: [] });
    eventHub.flushThrottled();
    await Promise.resolve();
    expect(got.at(-1)).toEqual({ canvasId: "c-pool-empty", nodeIds: [] });
    off();
  });
});

describe("instruments (P5.5 gate): system.snapshot.media and the Processes Media card", () => {
  it("system.snapshot carries the media stats, plain and complete", async () => {
    const { createCommandBus } = await import("../src/kernel/commands/bus");
    const { registerCoreCommands } = await import("../src/commands/registerCore");
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    const r = await bus.dispatch("system.snapshot", {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { scheduler, ...media } = (r.value as { media: Record<string, number> & { scheduler: Record<string, unknown> } }).media;
    // FP1-3 added the four grade budgets (bake / contexts / frame / graded posters); M2 the media scheduler's queue
    expect(Object.keys(media).sort()).toEqual(["activeVideoSlots", "blobBytesEstimate", "foreignUrls", "gradeBakeMs", "gradeContexts", "gradeFrameMs", "gradedPosters", "peakVideoSlots", "probeCacheHits", "probeCacheMisses", "urlCacheHits", "urlCacheMisses", "urls"]);
    for (const v of Object.values(media)) expect(typeof v).toBe("number");
    // the queue is plain too: a number per lane for queued / running, then plain counts
    expect(Object.keys(scheduler).sort()).toEqual(["cancelled", "done", "failed", "flushes", "parked", "queued", "running"]);
    for (const k of ["queued", "running"]) expect(Object.keys(scheduler[k] as object).sort()).toEqual(["decode", "encode", "gpu", "io", "worker"]);
    expect(JSON.parse(JSON.stringify(scheduler))).toEqual(scheduler);
    expect(SOURCES["/src/plugins/processes/ProcessesView.tsx"]).toContain("mediaService.stats()");
    // the snapshot is the live singleton, not a fresh cache: activity moves it
    primePosterUrl("poster:snapshot-probe", new Blob(["1234"]));
    const rel = acquireVideoSlot("test");
    const again = await bus.dispatch("system.snapshot", {});
    rel();
    if (!again.ok) return;
    const after = (again.value as { media: { urls: number; activeVideoSlots: number; blobBytesEstimate: number } }).media;
    expect(after.urls).toBe(media.urls + 1);
    expect(after.activeVideoSlots).toBe(1);
    expect(after.blobBytesEstimate).toBe(media.blobBytesEstimate + 4);
  });
});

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
    const src = SOURCES["/src/plugins/settings/commands.ts"];
    expect(src).not.toContain("broll-"); // no database name is spelled in the UI any more
    expect(src).toContain("deleteAllDatabases");
    // the two databases opened through a const (not a literal) are the ones the drift regex cannot see — keep their count honest
    expect(Object.values(SOURCES).join("\n").match(/openDB\(\s*[A-Z_]+,/g)?.length).toBe(2);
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
    await s.close(); // this adapter is not the registered singleton — release it explicitly so the assertion is about the registry
    await closeAllDatabases();
    const r = await deleteAllDatabases();
    expect(r.deleted).toEqual(expect.arrayContaining(["broll-canvas", "broll-kernel"]));
    expect(r.blocked).toEqual([]); // the adapter's `blocking` handler let go of its own handle
    expect(await s.getPoster("poster:t")).toBeNull(); // a fresh, empty database
    expect((await openKernelDb()).objectStoreNames.contains("probeCache")).toBe(true); // re-created by the upgrade
  });

  it("a handle nobody releases is reported as blocked — never as deleted (the old reset called that success)", async () => {
    const raw = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("broll-gallery", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "id" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    // no onversionchange handler: this connection refuses to let go
    const r = await deleteAllDatabases();
    expect(r.blocked).toContain("broll-gallery");
    expect(r.deleted).not.toContain("broll-gallery");
    raw.close();
  });
});
