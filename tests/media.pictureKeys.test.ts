/**
 * Picture and waveform keys (the media standard R1/R3, step L2): which blob
 * key holds a card's picture, and the content keys its derived thumbnail and
 * waveform are persisted under. Keys are opaque and nest — never split.
 */
import { describe, expect, it } from "vitest";
import { peaksKeyOf, pictureSourceKey, PEAKS_PREFIX, THUMB_PREFIX, thumbKeyOf, type PictureFrom } from "../src/kernel/media/pictureKeys";
import { probeCacheKey } from "../src/kernel/media/probeCache";

/**
 * The media standard §9's manifest table (ui.media.picture per bundled type) — the manifests
 * declare it in the node-shell steps (F2a-F5; cardMediaOf defaults from the out port until then); this table stands in for them. The generators (flow.imageGen /
 * flow.videoGen and their one-version aliases imageGen / videoGen) show no picture.
 */
const PICTURE_OF: Record<string, PictureFrom> = {
  asset: "poster",
  genImage: "self",
  genVideo: "poster",
  "py.transcript": "none",
  "py.audio": "none",
  "seq.sequence": "deck",
  "flow.imageGen": "none",
  "flow.videoGen": "none",
  imageGen: "none",
  videoGen: "none",
  text: "none",
};

const key = (type: string, data: Record<string, unknown>) => pictureSourceKey(data, PICTURE_OF[type]);

describe("pictureSourceKey — every media node type", () => {
  it("asset video → its poster", () => {
    expect(key("asset", { kind: "video", path: "c:/a.mp4", posterKey: "poster:h:abc" })).toBe("poster:h:abc");
  });

  it("asset image: its poster when probed, else its own bytes, else nothing (a disk file never shows its original)", () => {
    expect(key("asset", { kind: "image", path: "c:/a.png", posterKey: "poster:h:img" })).toBe("poster:h:img");
    expect(key("asset", { kind: "image", path: "blob:x", blobKey: "prompt:img:1" })).toBe("prompt:img:1");
    expect(key("asset", { kind: "image", path: "c:/a.png" })).toBeNull();
  });

  it("asset video without a poster → null (colour + repair), even with clip bytes", () => {
    expect(key("asset", { kind: "video", path: "blob:x", blobKey: "genvid:1" })).toBeNull();
  });

  it("asset audio → no picture (the waveform is the card)", () => {
    expect(key("asset", { kind: "audio", path: "c:/a.wav" })).toBeNull();
  });

  it("genImage → its own bytes (self), no kind needed", () => {
    expect(key("genImage", { status: "ready", blobKey: "genimg:7" })).toBe("genimg:7");
    expect(key("genImage", { status: "queued" })).toBeNull();
  });

  it("genVideo → its poster; without one → null (never the clip bytes)", () => {
    expect(key("genVideo", { status: "ready", blobKey: "genvid:9", posterKey: "poster:genvid:9" })).toBe("poster:genvid:9");
    expect(key("genVideo", { status: "ready", blobKey: "genvid:9" })).toBeNull();
  });

  it("py.transcript (the captions card) → no picture, even with an old save's mirrored fields", () => {
    expect(key("py.transcript", { kind: "video", posterKey: "poster:h:src", blobKey: "genvid:3", words: [] })).toBeNull();
  });

  it("py.audio, seq.sequence, the generators (canonical ids and legacy aliases) and text → no card picture", () => {
    for (const t of ["py.audio", "seq.sequence", "flow.imageGen", "flow.videoGen", "imageGen", "videoGen", "text"]) {
      expect(key(t, { kind: "video", posterKey: "poster:x", blobKey: "b" }), t).toBeNull();
    }
  });

  it("ignores non-string and empty keys", () => {
    expect(pictureSourceKey({ posterKey: "", blobKey: 5 }, "self")).toBeNull();
    expect(pictureSourceKey({ posterKey: 3, kind: "image", blobKey: "k" }, "poster")).toBe("k");
  });
});

describe("thumbKeyOf", () => {
  it("prefixes and nests without splitting", () => {
    expect(THUMB_PREFIX).toBe("thumb:");
    expect(thumbKeyOf("poster:genvid:abc")).toBe("thumb:poster:genvid:abc");
    expect(thumbKeyOf("poster:h:1:2:3")).toBe("thumb:poster:h:1:2:3");
    expect(thumbKeyOf(thumbKeyOf("k"))).toBe("thumb:thumb:k");
  });
});

describe("peaksKeyOf", () => {
  it("a blob → peaks:<key>", () => {
    expect(PEAKS_PREFIX).toBe("peaks:");
    expect(peaksKeyOf({ src: "blob", key: "genvid:1" })).toBe("peaks:genvid:1");
  });

  it("a file with its identity → peaks:h:<probeCacheKey>; without one there is no key yet", () => {
    const h = { src: "file", path: "c:/clips/a.mp4" } as const;
    expect(peaksKeyOf(h, { size: 1024, mtime: 99 })).toBe(`peaks:h:${probeCacheKey("c:/clips/a.mp4", 1024, 99)}`);
    expect(peaksKeyOf(h, { size: 1024, mtime: 99 })).toBe(peaksKeyOf({ src: "file", path: "C:\\clips\\a.mp4" }, { size: 1024, mtime: 99 }));
    expect(peaksKeyOf(h, { size: 1025, mtime: 99 })).not.toBe(peaksKeyOf(h, { size: 1024, mtime: 99 }));
    expect(peaksKeyOf(h)).toBeNull();
  });

  it("an ephemeral URL → null (memory only)", () => {
    expect(peaksKeyOf({ src: "ephemeral", url: "blob:http://x/1" })).toBeNull();
  });
});
