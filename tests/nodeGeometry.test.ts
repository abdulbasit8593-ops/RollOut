/**
 * The node standard S1: the pure geometry behind a card's box and its ports
 * (src/kernel/registry/nodeGeometry.ts). No DOM, no React Flow — these are
 * the numbers createNode will turn into width / height / handles.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import "../src/canvas/nodeManifests";
import type { NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { NOTE_IN, type SizePolicy } from "../src/kernel/protocol/nodeUi";
import {
  bodyRect,
  equalAreaBox,
  HEADER_BAR_H,
  PORT,
  PORT_GAP,
  PORT_INSET,
  portLayout,
  portLayoutForHandles,
  ratioOf,
  sizeDeps,
  sizeFor,
  sizeOfPolicy,
} from "../src/kernel/registry/nodeGeometry";

/** the generated-result table as it was (gen-kit catalog.ts ASPECT_CARD, retired at F2b — the result manifests declare it as buckets now) */
const ASPECT_CARD: Record<string, { w: number; h: number }> = {
  "16:9": { w: 276, h: 155 },
  "4:3": { w: 248, h: 186 },
  "1:1": { w: 220, h: 220 },
  "3:4": { w: 186, h: 248 },
  "9:16": { w: 176, h: 313 },
};

/** The equal-area rule the node standard names (area 56000, long <= 330, short >= 120). */
const MEDIA: SizePolicy = { mode: "media", area: 56000, maxLong: 330, minShort: 120, ratio: { fromData: ["width", "height"], aspectField: "aspect", fallback: 0.5625 } };
/** Today's media card sizes as buckets (controller.ts cardSizeFor + the 170x236 processing placeholder). */
const TODAY: SizePolicy = {
  mode: "buckets",
  ratio: { fromData: ["width", "height"], fallback: 0.5625 },
  buckets: [
    { minRatio: 0, w: 172, h: 330 },
    { minRatio: 1, w: 272, h: 189 },
  ],
  pending: { w: 170, h: 236 },
};
/** today's rule, copied from src/state/controller.ts (cardSizeFor) */
const cardSizeFor = (width: number, height: number) => (width >= height ? { width: 272, height: 189 } : { width: 172, height: 330 });

const box = (b: { w: number; h: number } | null) => (b ? `${b.w}x${b.h}` : "null");
const sz = (p: SizePolicy, data: Record<string, unknown> = {}, o: { headerBar?: boolean; content?: { h: number } } = {}) => box(sizeOfPolicy(p, data, o));

function manifest(ui: Partial<NodeTypeManifest["ui"]>, ports: NodeTypeManifest["ports"]): NodeTypeManifest {
  return { id: "test.card", name: "Test", category: "test", ports, defaults: {}, agent: { description: "a test card" }, ui: { component: "TestNode", ...ui } };
}

/** A video generator shaped like the node standard's inventory row: 440x212, bar header, three in ports (two ghosted by mode). */
const VIDEO_GEN = manifest(
  {
    size: { mode: "fixed", w: 440, h: 212 },
    header: { variant: "bar", icon: "Clapperboard" },
    ports: {
      ref: { caption: "Refs", activeWhen: { field: "mode", equals: "ingredients" } },
      frameFirst: { caption: "1", activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
      frameLast: { caption: "2", activeWhen: { field: "mode", equals: "frames" }, showFilled: true },
    },
  },
  [
    NOTE_IN,
    { id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ingredients" },
    { id: "frameFirst", dataType: "image", direction: "in", capacity: 1, label: "First frame", slot: "first" },
    { id: "frameLast", dataType: "image", direction: "in", capacity: 1, label: "Last frame", slot: "last" },
    { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Results", system: true },
  ],
);

describe("sizeFor: the equal-area rule (media)", () => {
  it("9:16 -> 177x316, 16:9 -> 316x178, 1:1 -> 237x237, 4:3 -> 273x205, 3:4 -> 205x273", () => {
    expect(sz(MEDIA, { width: 1080, height: 1920 })).toBe("177x316");
    expect(sz(MEDIA, { width: 1920, height: 1080 })).toBe("316x178");
    expect(sz(MEDIA, { width: 1000, height: 1000 })).toBe("237x237");
    expect(sz(MEDIA, { width: 1440, height: 1080 })).toBe("273x205");
    expect(sz(MEDIA, { width: 1080, height: 1440 })).toBe("205x273");
  });

  it("falls back: aspectField when the pixel size is missing or not positive, then the fallback ratio", () => {
    expect(sz(MEDIA, { aspect: "16:9" })).toBe("316x178");
    expect(sz(MEDIA, { width: 0, height: 1080, aspect: "16:9" })).toBe("316x178");
    expect(sz(MEDIA, { width: "1920", height: 1080, aspect: "1:1" })).toBe("237x237");
    expect(sz(MEDIA, {})).toBe("177x316"); // fallback 0.5625
    expect(sz(MEDIA, { aspect: "wide" })).toBe("177x316");
    expect(sz(MEDIA, { aspect: "0:9" })).toBe("177x316");
    expect(ratioOf({ fallback: 1 }, { width: 10, height: 5 })).toBeNull(); // no source declared
  });

  it("clamps: a panorama and a sliver are clamped to [0.4, 2.5]; a custom clamp wins", () => {
    expect(sz(MEDIA, { width: 10000, height: 1000 })).toBe("330x132");
    expect(sz(MEDIA, { width: 1000, height: 10000 })).toBe("132x330");
    const tight: SizePolicy = { ...MEDIA, ratio: { ...MEDIA.ratio, clamp: [1, 1] } } as SizePolicy;
    expect(sz(tight, { width: 1920, height: 1080 })).toBe("237x237");
  });

  it("the long edge is capped, the short edge is floored, and the cap wins when both cannot hold", () => {
    expect(box(equalAreaBox({ area: 10000, maxLong: 330, minShort: 120 }, 1))).toBe("120x120"); // scaled up to minShort
    expect(box(equalAreaBox({ area: 200000, maxLong: 330, minShort: 120 }, 1))).toBe("330x330"); // scaled down to maxLong
    expect(box(equalAreaBox({ area: 56000, maxLong: 200, minShort: 150 }, 2.5))).toBe("200x150"); // re-capped: both limits hold, the ratio gives
  });

  it("every result is an integer box inside its limits, for ratios across the clamp", () => {
    for (let r = 0.3; r <= 3; r += 0.013) {
      const b = sizeOfPolicy(MEDIA, { width: r * 1000, height: 1000 });
      expect(Number.isInteger(b.w) && Number.isInteger(b.h)).toBe(true);
      expect(Math.max(b.w, b.h)).toBeLessThanOrEqual(330);
      expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(120);
      // no limit binds between about 1:1.9 and 1.9:1, so the area holds there (rounding only)
      if (r > 0.53 && r < 1.9) expect(Math.abs(b.w * b.h - 56000) / 56000).toBeLessThan(0.01);
    }
  });

  it("chrome rows and a bar header are ADDED to a picture-sized box", () => {
    const strip: SizePolicy = { ...MEDIA, chrome: { top: 10, bottom: 64 } } as SizePolicy;
    expect(sz(strip, { width: 1080, height: 1920 })).toBe(`177x${316 + 74}`);
    expect(sz(strip, { width: 1080, height: 1920 }, { headerBar: true })).toBe(`177x${316 + 74 + HEADER_BAR_H}`);
  });
});

describe("sizeFor: buckets reproduce today's card sizes", () => {
  it("272x189 for landscape and square, 172x330 for portrait, 170x236 while processing", () => {
    expect(sz(TODAY, { width: 1920, height: 1080 })).toBe("272x189");
    expect(sz(TODAY, { width: 1080, height: 1920 })).toBe("172x330");
    expect(sz(TODAY, { width: 500, height: 500 })).toBe("272x189");
    expect(sz(TODAY, {})).toBe("170x236"); // pending: no width / height yet
    const noPending: SizePolicy = { ...TODAY, pending: undefined } as SizePolicy;
    expect(sz(noPending, {})).toBe("172x330"); // the fallback ratio picks the bucket
  });

  it("matches controller.ts cardSizeFor on a grid of pixel sizes", () => {
    for (let w = 1; w <= 4000; w += 97) {
      for (let h = 1; h <= 4000; h += 89) {
        const want = cardSizeFor(w, h);
        expect(sz(TODAY, { width: w, height: h }), `${w}x${h}`).toBe(`${want.width}x${want.height}`);
      }
    }
  });

  it("can express the generated-result table (ASPECT_CARD) by aspect string, whatever the bucket order", () => {
    const results: SizePolicy = {
      mode: "buckets",
      ratio: { aspectField: "aspect", fallback: 0.5625 },
      buckets: [
        { minRatio: 1.5, ...ASPECT_CARD["16:9"] },
        { minRatio: 0, ...ASPECT_CARD["9:16"] },
        { minRatio: 1.15, ...ASPECT_CARD["4:3"] },
        { minRatio: 0.66, ...ASPECT_CARD["3:4"] },
        { minRatio: 0.9, ...ASPECT_CARD["1:1"] },
      ],
    };
    for (const [aspect, card] of Object.entries(ASPECT_CARD)) expect(sz(results, { aspect }), aspect).toBe(`${card.w}x${card.h}`);
  });
});

describe("sizeFor: fixed, auto, switch, and the manifest wrapper", () => {
  it("fixed is the whole box (a bar header is inside it)", () => {
    expect(sz({ mode: "fixed", w: 440, h: 212 }, {}, { headerBar: true })).toBe("440x212");
  });

  it("auto: the content height clamped into [minH, maxH]; minH before anything is measured", () => {
    const note: SizePolicy = { mode: "auto", w: 220, minH: 72, maxH: 480 };
    expect(sz(note)).toBe("220x72");
    expect(sz(note, {}, { content: { h: 140 } })).toBe("220x140");
    expect(sz(note, {}, { content: { h: 140.6 } })).toBe("220x141");
    expect(sz(note, {}, { content: { h: 9000 } })).toBe("220x480");
    expect(sz(note, {}, { content: { h: 3 } })).toBe("220x72");
    expect(sz(note, {}, { content: { h: Number.NaN } })).toBe("220x72");
  });

  it("switch picks a case by a string field, else the default", () => {
    const asset: SizePolicy = { mode: "switch", field: "kind", cases: { video: TODAY as never, image: TODAY as never, audio: { mode: "fixed", w: 300, h: 150 } }, default: TODAY as never };
    expect(sz(asset, { kind: "video", width: 1920, height: 1080 })).toBe("272x189");
    expect(sz(asset, { kind: "image", width: 1080, height: 1920 })).toBe("172x330");
    expect(sz(asset, { kind: "audio", width: 1920, height: 1080 })).toBe("300x150");
    expect(sz(asset, { kind: "toString", width: 1920, height: 1080 })).toBe("272x189"); // never a prototype key
    expect(sz(asset, { kind: 3 })).toBe("170x236");
  });

  it("sizeFor reads the manifest: null without ui.size (an apiVersion-1 plugin keeps its stored size), the bar header added to a media box", () => {
    expect(sizeFor(manifest({}, []), {})).toBeNull();
    expect(box(sizeFor(manifest({ size: MEDIA, header: { variant: "overlay" } }, []), { width: 1080, height: 1920 }))).toBe("177x316");
    expect(box(sizeFor(manifest({ size: MEDIA, header: { variant: "bar" } }, []), { width: 1080, height: 1920 }))).toBe(`177x${316 + HEADER_BAR_H}`);
    expect(box(sizeFor(manifest({ size: { mode: "auto", w: 220, minH: 72, maxH: 480 }, header: { variant: "bar" } }, []), {}, { h: 200 }))).toBe("220x200");
  });

  it("sizeDeps lists the data fields sizeFor reads", () => {
    expect([...sizeDeps(manifest({ size: MEDIA }, []))].sort()).toEqual(["aspect", "height", "width"]);
    expect([...sizeDeps(manifest({ size: { mode: "switch", field: "kind", cases: { audio: { mode: "fixed", w: 300, h: 150 } }, default: TODAY as never } }, []))].sort()).toEqual(["height", "kind", "width"]);
    expect(sizeDeps(manifest({ size: { mode: "fixed", w: 1, h: 1 } }, []))).toEqual([]);
    expect(sizeDeps(manifest({}, []))).toEqual([]);
    const m = manifest({ size: MEDIA }, []);
    expect(sizeDeps(m)).toBe(sizeDeps(m)); // cached per manifest
  });
});

describe("bodyRect", () => {
  it("the box minus a bar header and the chrome rows", () => {
    expect(bodyRect(manifest({ size: { mode: "fixed", w: 440, h: 212 }, header: { variant: "bar" } }, []), { w: 440, h: 212 })).toEqual({ x: 0, y: HEADER_BAR_H, w: 440, h: 212 - HEADER_BAR_H });
    expect(bodyRect(manifest({ size: MEDIA, header: { variant: "overlay" } }, []), { w: 177, h: 316 })).toEqual({ x: 0, y: 0, w: 177, h: 316 });
    const strip = manifest({ size: { ...MEDIA, chrome: { top: 6, bottom: 64 } } as SizePolicy, header: { variant: "bar" } }, []);
    expect(bodyRect(strip, { w: 164, h: 400 })).toEqual({ x: 0, y: HEADER_BAR_H + 6, w: 164, h: 400 - HEADER_BAR_H - 6 - 64 });
    expect(bodyRect(manifest({}, []), { w: 10, h: 10 })).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
});

describe("portLayout", () => {
  const BOX = { w: 440, h: 212 };
  const frames = portLayout(VIDEO_GEN, { mode: "frames" }, BOX);
  const ingredients = portLayout(VIDEO_GEN, { mode: "ingredients" }, BOX);
  const body = bodyRect(VIDEO_GEN, BOX);

  it("keeps declaration order and sides: the annotation in at the top centre, other ins left, outs right", () => {
    expect(frames.map((p) => `${p.id}:${p.side}`)).toEqual(["note:top", "ref:left", "frameFirst:left", "frameLast:left", "out:right"]);
    const note = frames[0];
    expect([note.x, note.y]).toEqual([BOX.w / 2 - PORT / 2, -PORT / 2]);
    for (const p of frames.filter((q) => q.side === "left")) expect(p.x).toBe(-PORT / 2);
    expect(frames[4].x).toBe(BOX.w - PORT / 2);
    expect(frames[4]).toMatchObject({ system: true, dataType: "video", direction: "out" });
  });

  it("stacks one side around the body's middle, PORT_GAP apart, in integers inside the body", () => {
    const left = frames.filter((p) => p.side === "left").map((p) => p.y);
    expect(left[1] - left[0]).toBe(PORT_GAP);
    expect(left[2] - left[1]).toBe(PORT_GAP);
    expect(left[1] + PORT / 2).toBe(Math.round(body.y + body.h / 2));
    expect(frames[4].y + PORT / 2).toBe(Math.round(body.y + body.h / 2)); // a lone out port is centred on the body
    for (const p of frames) {
      expect(Number.isInteger(p.x) && Number.isInteger(p.y), p.id).toBe(true);
      if (p.side !== "top") {
        expect(p.y).toBeGreaterThanOrEqual(body.y);
        expect(p.y + PORT).toBeLessThanOrEqual(body.y + body.h);
      }
    }
  });

  it("ghosts keep their slot: a mode toggle changes `active` only, never an anchor", () => {
    expect(ingredients.map(({ active: _a, ...rest }) => rest)).toEqual(frames.map(({ active: _a, ...rest }) => rest));
    expect(frames.map((p) => p.active)).toEqual([true, false, true, true, true]);
    expect(ingredients.map((p) => p.active)).toEqual([true, true, false, false, true]);
  });

  it("resolves the data type from node data (an asset's out is image | video | audio)", () => {
    const asset = manifest({ size: TODAY }, [NOTE_IN, { id: "out", dataType: "asset", direction: "out", capacity: "many", label: "Media", resolveType: { fromData: "kind" } }]);
    expect(portLayout(asset, { kind: "video" }, { w: 272, h: 189 })[1].dataType).toBe("video");
    expect(portLayout(asset, { kind: "audio" }, { w: 272, h: 189 })[1].dataType).toBe("audio");
    expect(portLayout(asset, {}, { w: 272, h: 189 })[1].dataType).toBe("asset");
  });

  it("a crowded side is clamped PORT_INSET inside the body, and odd widths still give integers", () => {
    const many = manifest(
      { size: { mode: "fixed", w: 177, h: 80 } },
      Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, dataType: "image", direction: "in" as const, capacity: 1 as const, label: `${i}` })),
    );
    const places = portLayout(many, {}, { w: 177, h: 80 });
    expect(Math.min(...places.map((p) => p.y))).toBe(PORT_INSET);
    expect(Math.max(...places.map((p) => p.y))).toBe(80 - PORT - PORT_INSET);
    for (const p of places) expect(Number.isInteger(p.y)).toBe(true);
    const note = portLayout(manifest({}, [NOTE_IN]), {}, { w: 177, h: 316 })[0];
    expect(note).toMatchObject({ side: "top", x: Math.round(177 / 2 - PORT / 2), y: -PORT / 2 });
  });

  it("the header bar moves the body, so a bar card's ports centre below the bar", () => {
    const bar = manifest({ size: { mode: "fixed", w: 300, h: 150 }, header: { variant: "bar" } }, [{ id: "in", dataType: "video", direction: "in", capacity: 1, label: "Video" }]);
    const [p] = portLayout(bar, {}, { w: 300, h: 150 });
    expect(p.y + PORT / 2).toBe(Math.round(HEADER_BAR_H + (150 - HEADER_BAR_H) / 2));
  });

  it("an I20 placeholder gets exactly its stored edges' handles, a note on top", () => {
    const places = portLayoutForHandles(
      [
        { id: "note", direction: "in" },
        { id: "in", direction: "in" },
        { id: "out", direction: "out" },
      ],
      { w: 300, h: 200 },
    );
    expect(places.map((p) => `${p.id}:${p.side}:${p.dataType}`)).toEqual(["note:top:annotation", "in:left:unknown", "out:right:unknown"]);
    expect(places.every((p) => p.active && !p.system)).toBe(true);
    expect(portLayoutForHandles([], { w: 10, h: 10 })).toEqual([]);
  });
});

describe("purity", () => {
  it("nodeGeometry.ts and nodeUi.ts import no DOM, React or @xyflow", () => {
    for (const f of ["src/kernel/registry/nodeGeometry.ts", "src/kernel/protocol/nodeUi.ts"]) {
      const src = readFileSync(f, "utf8");
      const imports = [...src.matchAll(/^import[^;]*from\s+"([^"]+)"/gm)].map((m) => m[1]);
      expect(imports.filter((i) => /react|xyflow|tauri|zustand|^\.\.\/\.\.\//.test(i)), f).toEqual([]);
      expect(src).not.toMatch(/\b(document|window)\./);
    }
  });
});
