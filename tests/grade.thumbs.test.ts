/**
 * FP1-3 — graded thumbnails (I16): the pure LRU (200, least recently used
 * out, every leaver released = revoked), the cache key carries the grade's
 * hash, the headless render path answers null and caches nothing, the CORS
 * decision for foreign origins, and the source contract — the three cards
 * show `graded ?? poster`, and the thumbnail module never touches storage.
 */
import { afterEach, describe, expect, it } from "vitest";
import { THUMB_MAX, clearGradedPosters, createThumbCache, gradedPosterCount, renderGradedPoster, thumbKey } from "../src/media/grade/thumbs";
import { crossOriginFor } from "../src/media/grade/renderer";
import { adjustHash, defaultAdjust, mergeAdjust } from "../src/media/grade/schema";
import { gradeStats } from "../src/media/grade/gradeStats";

const SOURCES = import.meta.glob("/src/{canvas/nodes/GenImageNode.tsx,canvas/nodes/GenVideoNode.tsx,canvas/nodes/AssetNode.tsx,media/grade/thumbs.ts,media/grade/useGradedPoster.ts,media/MediaView.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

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
  it("the three cards show graded ?? poster through useGradedPoster; MediaView asks CORS for foreign media; thumbs.ts never imports storage (I16)", () => {
    for (const f of ["/src/canvas/nodes/GenImageNode.tsx", "/src/canvas/nodes/GenVideoNode.tsx", "/src/canvas/nodes/AssetNode.tsx"]) {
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
