/**
 * FP1-3 — graded thumbnails (I16): the pure LRU (200, least recently used
 * out, every leaver released = revoked), the cache key carries the grade's
 * hash, the headless render path answers null and caches nothing, the CORS
 * decision for foreign origins, and the source contract — the three cards
 * show `graded ?? poster`, and the thumbnail module never touches storage.
 *
 * M4 (the card media standard S5): the `graded` scheduler job — the tier's
 * picture at the tier's edge (GRADE_EDGE), on the gpu lane, NEVER started
 * while a gesture or playback is busy, one render per frame, the result kept
 * in the same LRU under the job key; an eviction tells the scheduler.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GRADE_EDGE, THUMB_MAX, clearGradedPosters, createThumbCache, gradedPosterCount, onGradedEvicted, peekGradedPoster, putGraded, renderGradedPoster, renderGradedUrl, thumbKey } from "../src/media/grade/thumbs";
import { createMediaScheduler, PRIORITY, type JobCtx, type JobHandler, type SchedulerDeps } from "../src/kernel/media/scheduler";
import { GRADED_KIND, gradedHandler, gradedJob, gradedJobKey, gradedJobPrefix, type GradedJobDeps } from "../src/media/jobs/gradedJob";
import { PICTURE_KIND, pictureJobKey } from "../src/media/jobs/pictureJobs";
import { crossOriginFor } from "../src/media/grade/renderer";
import { adjustHash, defaultAdjust, mergeAdjust } from "../src/media/grade/schema";
import { gradeStats } from "../src/media/grade/gradeStats";

const SOURCES = import.meta.glob("/src/{canvas/nodes/GenImageNode.tsx,canvas/nodes/GenVideoNode.tsx,media/grade/thumbs.ts,media/grade/useGradedPoster.ts,media/MediaView.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

afterEach(() => clearGradedPosters());

describe("the LRU", () => {
  it("keeps the newest 200, releases every leaver, peek touches recency, put replaces and releases the old URL, subscribers hear puts", () => {
    const released: string[] = [];
    const c = createThumbCache(3, (u) => released.push(u));
    let heard = 0;
    const off = c.subscribe(() => heard++);
    c.put("a", "url-a", 10);
    c.put("b", "url-b", 10);
    c.put("c", "url-c", 10);
    expect(c.peek("a")).toBe("url-a"); // a is now the most recent
    c.put("d", "url-d", 10); // b is the oldest → out
    expect(released).toEqual(["url-b"]);
    expect(c.has("b")).toBe(false);
    expect(c.size()).toBe(3);
    c.put("a", "url-a2", 10); // a replaced: the old URL is released, nothing evicted
    expect(released).toEqual(["url-b", "url-a"]);
    expect(c.peek("a")).toBe("url-a2");
    expect(heard).toBe(5);
    expect(createThumbCache.length).toBe(2); // M4: release(url, key) — the key tells the scheduler which result went
    c.clear();
    expect(released.length).toBe(5);
    expect(c.size()).toBe(0);
    off();
    expect(THUMB_MAX).toBe(200);
  });

  it("a PINNED key (a mounted card) is never evicted or revoked; eviction takes the oldest unpinned; the cache may exceed max while everything is pinned (review R2)", () => {
    const released: string[] = [];
    const c = createThumbCache(2, (u) => released.push(u));
    c.put("a", "url-a", 1);
    c.pin("a");
    c.pin("a"); // two cards show it
    c.put("b", "url-b", 1);
    c.put("c", "url-c", 1); // over max: a is pinned → b goes
    expect(released).toEqual(["url-b"]);
    expect(c.peek("a")).toBe("url-a");
    c.pin("c");
    c.pin("d"); // a card pins BEFORE it renders (the hook's order), so the fresh entry is protected too
    c.put("d", "url-d", 1); // a, c, d all pinned → nothing evictable: the cache grows past max
    expect(c.size()).toBe(3);
    expect(released).toEqual(["url-b"]);
    c.put("x", "url-x", 1); // an UNPINNED fresh entry (its card unmounted mid-render) is evictable at once
    expect(released).toEqual(["url-b", "url-x"]);
    expect(c.size()).toBe(3);
    c.unpin("a");
    expect(c.pinned("a")).toBe(true); // one card still shows it
    c.unpin("a");
    expect(c.pinned("a")).toBe(false);
    c.pin("e");
    c.put("e", "url-e", 1); // now a is the oldest unpinned → out
    expect(released).toEqual(["url-b", "url-x", "url-a"]);
    expect(c.has("c")).toBe(true);
    expect(c.size()).toBe(3);
  });

  it("the key carries the grade hash, so a different grade on the same poster is a different thumbnail", () => {
    const a = mergeAdjust(defaultAdjust(), { color: { temp: 10 } });
    const b = mergeAdjust(defaultAdjust(), { color: { temp: 20 } });
    expect(thumbKey("blob:x", a)).toBe(`${adjustHash(a)} blob:x`);
    expect(thumbKey("blob:x", a)).not.toBe(thumbKey("blob:x", b));
    expect(thumbKey("blob:x", a)).not.toBe(thumbKey("blob:y", a));
  });

  it("headless (no renderer): a render answers null, caches nothing, counts nothing", async () => {
    expect(await renderGradedPoster("blob:nothing", mergeAdjust(defaultAdjust(), { color: { temp: 10 } }))).toBeNull();
    expect(gradedPosterCount()).toBe(0);
    expect(gradeStats().posters).toBe(0);
  });
});

describe("crossOriginFor", () => {
  it("nothing for blob: / data: / same-origin, anonymous for a foreign origin (the Tauri asset protocol answers CORS), nothing without a location", () => {
    expect(crossOriginFor("blob:http://tauri.localhost/abc")).toBeUndefined();
    expect(crossOriginFor("data:image/png;base64,AAAA")).toBeUndefined();
    expect(crossOriginFor(null)).toBeUndefined();
    const had = "location" in globalThis;
    Object.defineProperty(globalThis, "location", { value: { href: "http://tauri.localhost/", origin: "http://tauri.localhost" }, configurable: true, writable: true });
    try {
      expect(crossOriginFor("http://asset.localhost/C%3A/clips/a.jpg")).toBe("anonymous");
      expect(crossOriginFor("http://tauri.localhost/poster.jpg")).toBeUndefined();
      expect(crossOriginFor("/relative.jpg")).toBeUndefined();
      expect(crossOriginFor("not a url ::")).toBeUndefined(); // a relative resolution → same origin
    } finally {
      if (!had) delete (globalThis as { location?: unknown }).location;
    }
  });
});

describe("the cards and the module in the source", () => {
  it("the result cards show graded ?? poster through useGradedPoster; MediaView asks CORS for foreign media; thumbs.ts never imports storage (I16)", () => {
    // F2a: the media card's grade is CardMedia's graded picture tier (tests/cardMedia.characterization.test.ts)
    for (const f of ["/src/canvas/nodes/GenImageNode.tsx", "/src/canvas/nodes/GenVideoNode.tsx"]) {
      expect(SOURCES[f], f).toContain("useGradedPoster(");
      expect(SOURCES[f], f).toMatch(/src=\{graded( \?\? |\})/); // FP3-0: through PosterImg (onError → the average colour)
    }
    expect(SOURCES["/src/canvas/nodes/GenVideoNode.tsx"]).toMatch(/<video className="poster" src=\{clipUrl\}/); // the hover preview stays the raw clip
    expect(SOURCES["/src/media/MediaView.tsx"]).toContain("crossOrigin={crossOriginFor(url)}");
    const thumbs = SOURCES["/src/media/grade/thumbs.ts"];
    expect(thumbs).not.toMatch(/storage|getStorage|putPoster|indexedDB/i);
    expect(thumbs).toContain("registerForeign(");
    expect(thumbs).toContain("releaseForeign(");
    const hook = SOURCES["/src/media/grade/useGradedPoster.ts"];
    expect(hook).not.toMatch(/import[^\n]*liveEdit/); // cards re-render on a COMMIT, never per slider input — the hook never reads the live override
    expect(hook).toContain("pinGradedPoster(key)"); // a mounted card pins its key (review R2)
    expect(hook).toContain("return unpin;");
    const view = SOURCES["/src/media/MediaView.tsx"];
    expect(view).toContain("(showImage && !p.yieldSlot)"); // a yielding box gives up the lease too (review R4)
    expect(view).toContain('controls={nativeControls}'); // the native bar cannot draw above the graded canvas (review R3)
  });
});

describe("the graded job (M4 — the card media standard S5)", () => {
  const a = mergeAdjust(defaultAdjust(), { color: { temp: 10 } });

  function harness(busy0: boolean) {
    const rafs: (() => void)[] = [];
    let busy = busy0;
    const watchers = new Set<() => void>();
    const deps: SchedulerDeps = {
      raf: (cb) => void rafs.push(cb),
      idle: (cb) => void cb(),
      isBusy: () => busy,
      watchBusy: (cb) => (watchers.add(cb), () => void watchers.delete(cb)),
    };
    const s = createMediaScheduler(deps);
    const renders: [string, number][] = [];
    const frames: (() => void)[] = [];
    const kept = new Map<string, string>();
    const gdeps: GradedJobDeps = {
      frame: () => new Promise<void>((r) => frames.push(r)),
      peek: (k) => kept.get(k) ?? null,
      render: vi.fn(async (src: string, _a, edge: number) => {
        renders.push([src, edge]);
        return { url: `graded:${src}@${edge}`, bytes: 10 };
      }),
      put: (k, url) => void kept.set(k, url),
      release: vi.fn(),
    };
    const picture: JobHandler = { kind: PICTURE_KIND, lane: "io", holdWhileBusy: false, run: async (p) => `blob:${(p as { tier: string }).tier}` };
    s.register(picture);
    s.register(gradedHandler(gdeps));
    const settle = async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
    };
    const flushFrames = () => {
      for (const f of frames.splice(0)) f();
      for (const f of rafs.splice(0)) f();
    };
    return { s, renders, kept, gdeps, settle, flushFrames, setBusy: (v: boolean) => { busy = v; if (!v) for (const w of [...watchers]) w(); } };
  }

  it("keys: graded(<source>)(<tier>:<hash>) — one prefix covers every tier and grade of a source; the job is gpu-lane and held while busy", () => {
    expect(gradedJobKey("poster:a", "thumb", a)).toBe(`graded(poster:a)(thumb:${adjustHash(a)})`);
    expect(gradedJobKey("poster:a", "poster", a).startsWith(gradedJobPrefix("poster:a"))).toBe(true);
    expect(gradedJobKey("poster:ab", "thumb", a).startsWith(gradedJobPrefix("poster:a"))).toBe(false);
    expect(gradedJob("k", "poster", a)).toEqual({ kind: GRADED_KIND, key: gradedJobKey("k", "poster", a), params: { sourceKey: "k", tier: "poster", adjust: a } });
    const h = gradedHandler({ frame: async () => {}, peek: () => null, render: async () => null, put: () => {}, release: () => {} });
    expect(h.lane).toBe("gpu");
    expect(h.holdWhileBusy).toBe(true);
  });

  it("never starts while a gesture or playback is busy; renders the tier's picture at GRADE_EDGE once busy ends, one frame later", async () => {
    const t = harness(true);
    t.s.declare("card-1", [gradedJob("poster:a", "thumb", a)], PRIORITY.visible);
    await t.settle();
    t.flushFrames();
    await t.settle();
    expect(t.renders).toEqual([]); // held: nothing rendered during the gesture
    expect(t.s.stats().running.gpu).toBe(0);
    t.setBusy(false);
    await t.settle();
    expect(t.renders).toEqual([]); // it waits for a frame before it renders
    t.flushFrames();
    await t.settle();
    expect(t.renders).toEqual([["blob:thumb", GRADE_EDGE.thumb]]);
    t.flushFrames(); // the scheduler's one flush
    const key = gradedJobKey("poster:a", "thumb", a);
    expect(t.s.peek(key)).toEqual({ ok: true, value: "graded:blob:thumb@480" });
    expect(t.kept.get(key)).toBe("graded:blob:thumb@480"); // kept in the in-memory LRU under the JOB key
  });

  it("the poster tier renders at 1280; a kept LRU entry answers without a render; no renderer = null (the plain picture shows)", async () => {
    const t = harness(false);
    t.s.declare("card-2", [gradedJob("poster:b", "poster", a)], PRIORITY.interactive);
    await t.settle();
    t.flushFrames();
    await t.settle();
    expect(t.renders).toEqual([["blob:poster", GRADE_EDGE.poster]]);
    const kept = harness(false);
    kept.kept.set(gradedJobKey("poster:c", "thumb", a), "blob:kept");
    kept.s.declare("card-3", [gradedJob("poster:c", "thumb", a)], PRIORITY.visible);
    await kept.settle();
    kept.flushFrames();
    expect(kept.renders).toEqual([]);
    expect(kept.s.peek(gradedJobKey("poster:c", "thumb", a))).toEqual({ ok: true, value: "blob:kept" });
    const none = gradedHandler({ frame: async () => {}, peek: () => null, render: async () => null, put: vi.fn(), release: vi.fn() });
    const ctx = { signal: new AbortController().signal, priority: PRIORITY.visible, need: (async () => ({ ok: true as const, value: "blob:x" })) as JobCtx["need"] };
    expect(await none.run({ sourceKey: "k", tier: "thumb", adjust: a }, ctx)).toBeNull();
  });

  it("a need that went away mid-render gives its URL back instead of keeping it", async () => {
    const ctrl = new AbortController();
    const release = vi.fn();
    const put = vi.fn();
    const h = gradedHandler({ frame: async () => {}, peek: () => null, render: async () => { ctrl.abort(); return { url: "blob:late", bytes: 1 }; }, put, release });
    const ctx = { signal: ctrl.signal, priority: PRIORITY.visible, need: (async () => ({ ok: true as const, value: "blob:x" })) as JobCtx["need"] };
    await expect(h.run({ sourceKey: "k", tier: "thumb", adjust: a }, ctx)).rejects.toMatchObject({ code: "CANCELLED" });
    expect(release).toHaveBeenCalledWith("blob:late");
    expect(put).not.toHaveBeenCalled();
  });

  it("the app LRU: putGraded keeps under the job key, an eviction or clear is heard with the key (the scheduler forgets it); a re-put of the same key is not an eviction", () => {
    const heard: string[] = [];
    const off = onGradedEvicted((k) => heard.push(k));
    const k = gradedJobKey("poster:z", "thumb", a);
    putGraded(k, "blob:z1", 5);
    expect(peekGradedPoster(k)).toBe("blob:z1");
    putGraded(k, "blob:z2", 5);
    expect(heard).toEqual([]);
    clearGradedPosters();
    expect(heard).toEqual([k]);
    off();
  });

  it("headless: the shared render answers null (no WebGL2), so the job shows the plain picture", async () => {
    expect(await renderGradedUrl("blob:nothing", a, GRADE_EDGE.thumb)).toBeNull();
    expect(pictureJobKey("k", "thumb")).toBe("picture.thumb(k)");
  });
});
