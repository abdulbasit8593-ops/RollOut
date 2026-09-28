/**
 * FP2-0 — posters: the size rule is pure (never upscaled, longest edge 1280),
 * and the three regressions behind "the Library keeps loading" are pinned in
 * the source — the media-URL hook catches a failed read and scopes its state
 * to the handle, the probe asks for CORS only off-origin and survives a
 * tainted readback, and the card has a retry instead of an endless spinner.
 */
import { describe, expect, it } from "vitest";
import { POSTER_MAX, POSTER_QUALITY, posterSize } from "../src/media/probe";
import { GRADE_EDGE } from "../src/media/grade/thumbs";
import { THUMB_EDGE } from "../src/media/tiers";

const SOURCES = import.meta.glob("/src/{media/useMediaUrl.ts,media/probe.ts,plugins/library/LibraryView.tsx,plugins/library/libraryStore.ts,media/grade/thumbs.ts}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("posterSize", () => {
  it("caps the longest edge at 1280 and never upscales; the encode is quality 0.9", () => {
    expect(POSTER_MAX).toBe(1280);
    expect(POSTER_QUALITY).toBe(0.9);
    expect(posterSize(3840, 2160)).toEqual([1280, 720]);
    expect(posterSize(1080, 1920)).toEqual([720, 1280]);
    expect(posterSize(640, 360)).toEqual([640, 360]); // small stays small
    expect(posterSize(0, 0)).toEqual([1, 1]);
  });
});

describe("the spinner regressions stay fixed (source pins)", () => {
  it("useMediaUrl catches a failed read, scopes its state to the handle id and carries the wiring import", () => {
    const src = SOURCES["/src/media/useMediaUrl.ts"];
    expect(src).toContain('import "./mediaWiring"');
    expect(src).toContain(".catch(() => alive && setState({ id, url: null }))");
    expect(src).toContain("return state.id === id ? state.url : null;");
  });
  it("the probe asks for CORS only off-origin, keeps a tainted average-colour readback from losing the poster, and downscales in steps", () => {
    const src = SOURCES["/src/media/probe.ts"];
    expect(src).not.toContain('video.crossOrigin = "anonymous"');
    expect(src).toContain("crossOriginFor(src)");
    expect(src).toMatch(/imageSmoothingQuality = "high"/);
    expect(src).toContain('return { avgColor: "rgb(58, 58, 58)", dark: false }');
  });
  it("a card without a poster offers a retry; a failed probe clears probeQueued; a gone poster is made again; the tab resets an embed's filters", () => {
    const view = SOURCES["/src/plugins/library/LibraryView.tsx"];
    expect(view).toContain("lib-thumb-retry");
    expect(view).toContain("useLibrary.getState().reprobe(item.id)");
    expect(view).toContain("useLibrary.getState().posterMissing(item.id)");
    expect(view).toContain("embedOwnsFilters");
    const store = SOURCES["/src/plugins/library/libraryStore.ts"];
    expect(store).not.toContain('console.warn("library.probe"');
    expect(store).toContain("regenerateThumbnails: () => {");
    // media S10: an image item's probe keeps its 1280 picture + 480 thumbnail too (the grid shows the thumbnail tier, not the file)
    expect(store).toContain('probeAndPoster(isrc, "image")');
    expect(store.match(/storePicture\(\{ sourceKey: posterKey, bytes: result\.poster, thumb: result\.thumb, replace: true \}\)/g)?.length).toBe(2);
    // an image is probed only while it has no size: Retry / a lost picture / Regenerate clear its size too, or a gone image picture is never made again
    expect(store).toMatch(/reprobe: \(id\) => \{[^}]*freshForProbe\(/);
    expect(store).toMatch(/function freshForProbe[\s\S]*?"image" \? \{ \.\.\.it, posterKey: undefined, width: undefined, height: undefined/);
    // M4 (the card media standard S5): a graded picture is rendered at its TIER's edge - the thumbnail's 480, the poster's 1280 -
    // never smaller than the picture it grades, and never the 1280 for a thumbnail-sized card
    expect(GRADE_EDGE).toEqual({ thumb: 480, poster: 1280 });
    expect(GRADE_EDGE.thumb).toBe(THUMB_EDGE);
    expect(GRADE_EDGE.poster).toBe(POSTER_MAX);
    expect(SOURCES["/src/media/grade/thumbs.ts"]).toContain("GRADE_EDGE = Object.freeze({ thumb: 480, poster: 1280 } as const)");
    expect(SOURCES["/src/media/grade/thumbs.ts"]).not.toMatch(/THUMB_EDGE = 1280/);
  });
});
