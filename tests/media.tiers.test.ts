/**
 * Picture tiers (the media standard R1, step L2): one pure function picks
 * colour / 480 thumb / 1280 poster from the card's drawn size, the SETTLED
 * zoom and the pixel scale, with hysteresis on both boundaries — and the zoom
 * pair is the one the canvas LOD shares (enter below 0.25, leave above 0.32).
 */
import { describe, expect, it } from "vitest";
import {
  COLOR_ENTER_ZOOM,
  COLOR_LEAVE_ZOOM,
  isLowZoom,
  pictureTier,
  pixelScale,
  POSTER_ENTER,
  POSTER_LEAVE,
  THUMB_EDGE,
  THUMB_QUALITY,
  THUMB_TYPE,
  thumbSize,
  type PictureTier,
} from "../src/media/tiers";

const tier = (cssLongEdge: number, zoom: number, scale: number, prev: PictureTier | null = null) => pictureTier({ cssLongEdge, zoom, pixelScale: scale, prev });

describe("the tier constants", () => {
  it("pins the thumbnail format and the one hysteresis pair", () => {
    expect(THUMB_EDGE).toBe(480);
    expect(THUMB_QUALITY).toBe(0.8);
    expect(THUMB_TYPE).toBe("image/webp");
    expect([COLOR_ENTER_ZOOM, COLOR_LEAVE_ZOOM]).toEqual([0.25, 0.32]);
    expect(THUMB_EDGE * POSTER_ENTER).toBe(720);
    expect(THUMB_EDGE * POSTER_LEAVE).toBe(600);
  });
});

describe("pictureTier — the table", () => {
  it.each([
    // [what, longEdge, zoom, pixelScale, prev, expected]
    ["272x189 landscape card, zoom 1, DPR 1", 272, 1, 1, null, "thumb"],
    ["272x189 landscape card, zoom 1, DPR 1.5", 272, 1, 1.5, null, "thumb"],
    ["272x189 landscape card, zoom 1, DPR 2", 272, 1, 2, null, "thumb"],
    ["172x330 portrait card, zoom 1, DPR 2 = 660 px (under 720)", 330, 1, 2, null, "thumb"],
    ["272 card at zoom 2, DPR 1.5 = 816 px", 272, 2, 1.5, null, "poster"],
    ["zoom 0.26 coming from thumb (above 0.25)", 272, 0.26, 1, "thumb", "thumb"],
    ["zoom 0.24 coming from thumb", 272, 0.24, 1, "thumb", "color"],
    ["zoom 0.30 coming from color (under 0.32)", 272, 0.3, 1, "color", "color"],
    ["zoom 0.32 coming from color (not above 0.32)", 272, 0.32, 1, "color", "color"],
    ["zoom 0.33 coming from color", 272, 0.33, 1, "color", "thumb"],
    ["zoom 0.25 on first mount (not below 0.25)", 272, 0.25, 1, null, "thumb"],
    ["from poster, need 650 (above 600)", 650, 1, 1, "poster", "poster"],
    ["from poster, need 590", 590, 1, 1, "poster", "thumb"],
    ["from thumb, need 700 (under 720)", 700, 1, 1, "thumb", "thumb"],
    ["from thumb, need 730", 730, 1, 1, "thumb", "poster"],
    ["off the canvas: zoom 1, a 560 px Inspector preview at DPR 1.5", 560, 1, 1.5, null, "poster"],
  ] as const)("%s → %s", (_what, edge, zoom, scale, prev, expected) => {
    expect(tier(edge, zoom, scale, prev)).toBe(expected);
  });

  it("a poster-tier card zoomed far out goes straight to colour", () => {
    expect(tier(272, 0.2, 2, "poster")).toBe("color");
  });
});

describe("isLowZoom — the hysteresis the LOD shares", () => {
  it("enters below 0.25 and leaves only above 0.32", () => {
    expect(isLowZoom(0.26, false)).toBe(false);
    expect(isLowZoom(0.249, false)).toBe(true);
    expect(isLowZoom(0.3, true)).toBe(true);
    expect(isLowZoom(0.32, true)).toBe(true);
    expect(isLowZoom(0.321, true)).toBe(false);
  });

  it("a zoom that oscillates inside the band never flips", () => {
    let low = true;
    const flips: number[] = [];
    for (const z of [0.26, 0.31, 0.27, 0.3, 0.26, 0.315]) {
      const next = isLowZoom(z, low);
      if (next !== low) flips.push(z);
      low = next;
    }
    expect(flips).toEqual([]);
  });
});

describe("pixelScale", () => {
  it("the WebView zoom is already inside the DPR: webview mode ignores the percentage", () => {
    expect(pixelScale(1.5, { mode: "webview", pct: 150 })).toBe(1.5);
    expect(pixelScale(2, { mode: "none", pct: 100 })).toBe(2);
  });

  it("the CSS-zoom fallback multiplies", () => {
    expect(pixelScale(1.5, { mode: "css", pct: 125 })).toBeCloseTo(1.875);
    expect(pixelScale(2, { mode: "css", pct: 80 })).toBeCloseTo(1.6);
  });
});

describe("thumbSize", () => {
  it("caps the long edge at 480 and keeps the aspect", () => {
    expect(thumbSize(1920, 1080)).toEqual([480, 270]);
    expect(thumbSize(1080, 1920)).toEqual([270, 480]);
    expect(thumbSize(1280, 720, 240)).toEqual([240, 135]);
  });

  it("never upscales and never returns a zero side", () => {
    expect(thumbSize(320, 200)).toEqual([320, 200]);
    expect(thumbSize(480, 480)).toEqual([480, 480]);
    expect(thumbSize(4000, 2)).toEqual([480, 1]);
    expect(thumbSize(0, 0)).toEqual([1, 1]);
  });
});
