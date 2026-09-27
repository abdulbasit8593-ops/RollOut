/**
 * cardMediaOf (the card media standard R2, rebuild step M4): the ONE
 * description of what a card shows, for every bundled node type — decided
 * from the node's own data and its manifest (`ui.media` where declared, else
 * the media its out port carries), never from a type id.
 */
import { describe, expect, it } from "vitest";
import "../src/canvas/nodeManifests";
import { registerDataType } from "../src/kernel/registry/dataTypes";
import { getNodeType, registerChipsFn, registerNodeType } from "../src/kernel/registry/nodeTypes";
import { AUDIO_CHIPS_ID, audioChips, TRANSCRIPT_CHIPS_ID, transcriptChips } from "../src/plugins/python-models/chips";
import { PY_DATA_TYPES, PY_NODE_TYPES } from "../src/plugins/python-models/nodeTypes";
import { SEQ_DATA_TYPES, SEQ_NODE_TYPES } from "../src/plugins/sequence-node";
import { SEQ_CHIPS_ID, seqChips } from "../src/plugins/sequence-node/summary";
import { CARD_FALLBACK_COLOR, cardMediaOf, withSourceFallback } from "../src/media/card/cardMediaOf";
import { defaultAdjust, mergeAdjust } from "../src/media/grade/schema";

for (const t of [...PY_DATA_TYPES, ...SEQ_DATA_TYPES]) registerDataType(t);
// the python and sequence manifests name their header chips functions (the plugins register them in activate, before the types)
registerChipsFn(AUDIO_CHIPS_ID, audioChips);
registerChipsFn(TRANSCRIPT_CHIPS_ID, transcriptChips);
registerChipsFn(SEQ_CHIPS_ID, seqChips);
for (const m of [...PY_NODE_TYPES, ...SEQ_NODE_TYPES]) registerNodeType(m);
// a neutral test type that DECLARES its card media (the manifest wins over the out-port default)
registerNodeType({
  id: "cmo.still",
  name: "Declared still",
  category: "media",
  ports: [{ id: "out", dataType: "video", direction: "out", capacity: "many", label: "Video" }],
  defaults: {},
  agent: { description: "test", paramsHint: "test" },
  ui: { component: "X", media: { picture: "self", hover: "none", fit: "contain", grade: false } },
});

const of = (type: string, data: Record<string, unknown>) => cardMediaOf({ id: `n-${type}`, type, data });
const graded = mergeAdjust(defaultAdjust(), { color: { temp: 12 } });

describe("cardMediaOf — every bundled type", () => {
  it("asset video: its poster, the clip on hover, a repair only with clip bytes", () => {
    const disk = of("asset", { kind: "video", status: "ready", path: "c:/a.mp4", posterKey: "poster:h:a", avgColor: "rgb(1, 2, 3)", width: 1920, height: 1080, durationSec: 12 });
    expect(disk).toMatchObject({ kind: "video", picture: "poster", pictureKey: "poster:h:a", clip: { src: "file", path: "c:/a.mp4" }, sound: null, hover: "video", ready: true, wave: false, fit: "cover", repair: null, avgColor: "rgb(1, 2, 3)", durationSec: 12 });
    expect(disk.aspect).toBeCloseTo(16 / 9);
    const blob = of("asset", { kind: "video", status: "ready", path: "blob:x", blobKey: "genvid:1", posterKey: "poster:genvid:1" });
    expect(blob.repair).toEqual({ blobKey: "genvid:1", posterKey: "poster:genvid:1" });
    expect(blob.clip).toEqual({ src: "blob", key: "genvid:1" });
  });

  it("asset image: its probed poster, else its own bytes, else colour (a disk original never shows); no hover", () => {
    // F2a: the asset manifest declares picture "poster" for every kind — an image's poster, else its own bytes
    expect(getNodeType("asset")!.ui.media).toEqual({ picture: "poster", hover: "video", grade: true });
    expect(of("asset", { kind: "image", status: "ready", path: "c:/a.png", posterKey: "poster:h:i" })).toMatchObject({ kind: "image", picture: "poster", pictureKey: "poster:h:i", hover: "none", clip: null });
    expect(of("asset", { kind: "image", status: "ready", path: "blob:y", blobKey: "prompt:img:1" }).pictureKey).toBe("prompt:img:1");
    expect(of("asset", { kind: "image", status: "ready", path: "c:/a.png" }).pictureKey).toBeNull();
  });

  it("asset audio: no picture (a sound card draws its waveform, whatever the manifest's picture says), the waveform of its sound, no hover", () => {
    const a = of("asset", { kind: "audio", status: "ready", path: "c:/a.wav", durationSec: 30, trim: { inSec: 2, outSec: 10 } });
    expect(a).toMatchObject({ kind: "audio", picture: "none", pictureKey: null, wave: true, sound: { src: "file", path: "c:/a.wav" }, clip: null, hover: "none", trim: { inSec: 2, outSec: 10 } });
  });

  it("an asset still processing is not ready: no picture, no clip, no hover", () => {
    expect(of("asset", { kind: "video", status: "processing", path: "c:/a.mp4", posterKey: "poster:h:a" })).toMatchObject({ ready: false, pictureKey: null, clip: null, hover: "none" });
  });

  it("genImage shows its own bytes; genVideo its poster with the clip on hover", () => {
    expect(of("genImage", { status: "ready", blobKey: "genimg:7" })).toMatchObject({ kind: "image", picture: "self", pictureKey: "genimg:7", hover: "none" });
    expect(of("genImage", { status: "queued" })).toMatchObject({ ready: false, pictureKey: null });
    const v = of("genVideo", { status: "ready", blobKey: "genvid:9", posterKey: "poster:genvid:9" });
    expect(v).toMatchObject({ kind: "video", pictureKey: "poster:genvid:9", clip: { src: "blob", key: "genvid:9" }, hover: "video", repair: { blobKey: "genvid:9", posterKey: "poster:genvid:9" } });
    expect(of("genVideo", { status: "ready", blobKey: "genvid:9" }).pictureKey).toBeNull(); // never the clip bytes as a picture
  });

  it("py.transcript is a video card (its mirrored poster, hover); py.audio is a waveform; py.transcribe shows nothing", () => {
    expect(of("py.transcript", { kind: "video", posterKey: "poster:h:src", blobKey: "genvid:3", words: [] })).toMatchObject({ kind: "video", pictureKey: "poster:h:src", hover: "video" });
    expect(of("py.audio", { kind: "audio", status: "ready", sourceNodeId: "v", blobKey: "genvid:3" })).toMatchObject({ kind: "audio", wave: true, pictureKey: null, sound: { src: "blob", key: "genvid:3" } });
    expect(of("py.transcribe", { status: "idle" })).toMatchObject({ kind: null, picture: "none", pictureKey: null, wave: false, hover: "none" });
    expect(of("py.transcript", { kind: "video", posterKey: "poster:h:src", blobKey: "genvid:3" }).fit).toBe("contain"); // F4: the manifest declares it
  });

  it("withSourceFallback: an Audio card without bytes of its own draws its source video's (ui.media.sourceFallback, F4)", () => {
    expect(getNodeType("py.audio")!.ui.media).toEqual({ picture: "none", hover: "none", wave: true, sourceFallback: true });
    const bare = of("py.audio", { kind: "audio", status: "ready", sourceNodeId: "v" });
    expect(bare.sound).toBeNull();
    const src = { handle: { src: "file", path: "C:/v.mp4" } as const, durationSec: 9 };
    expect(withSourceFallback(bare, src)).toMatchObject({ sound: { src: "file", path: "C:/v.mp4" }, durationSec: 9 });
    const own = of("py.audio", { kind: "audio", status: "ready", sourceNodeId: "v", blobKey: "genvid:3", durationSec: 4 });
    expect(withSourceFallback(own, src)).toBe(own); // its own bytes win
    expect(withSourceFallback(bare, null)).toBe(bare);
    expect(withSourceFallback(bare, { handle: null })).toBe(bare);
    const video = of("asset", { kind: "video", status: "ready", path: "C:/a.mp4" });
    expect(withSourceFallback(video, src)).toBe(video); // only a sound card falls back
  });

  it("the generators (canonical ids and one-version aliases), text and the sequence card carry no card media here", () => {
    for (const t of ["flow.imageGen", "flow.videoGen", "imageGen", "videoGen", "text", "seq.sequence"]) {
      expect(getNodeType(t), t).toBeDefined();
      expect(of(t, { kind: "video", posterKey: "poster:x", blobKey: "b", status: "ready" }), t).toMatchObject({ kind: null, pictureKey: null, clip: null, hover: "none", wave: false });
    }
  });

  it("an unknown type is colour only", () => {
    expect(of("weather.card", { posterKey: "poster:x" })).toMatchObject({ kind: null, pictureKey: null, avgColor: CARD_FALLBACK_COLOR });
  });
});

describe("cardMediaOf — the rules", () => {
  it("a manifest's ui.media wins over the out-port default (picture, hover, fit, grade)", () => {
    const d = of("cmo.still", { posterKey: "poster:p", blobKey: "own:1", adjust: graded, status: "ready" });
    expect(d).toMatchObject({ kind: "video", picture: "self", pictureKey: "poster:p", hover: "none", fit: "contain", adjust: null });
  });

  it("a stacked card never plays on hover", () => {
    expect(of("genVideo", { status: "ready", blobKey: "genvid:9", posterKey: "poster:genvid:9", stacked: true }).hover).toBe("none");
  });

  it("an effective grade is carried; an ineffective or malformed one reads null", () => {
    expect(of("genImage", { status: "ready", blobKey: "g", adjust: graded }).adjust).toEqual(graded);
    expect(of("genImage", { status: "ready", blobKey: "g", adjust: defaultAdjust() }).adjust).toBeNull();
    expect(of("genImage", { status: "ready", blobKey: "g", adjust: { nonsense: true } }).adjust).toBeNull();
  });

  it("the colour falls back to the one constant; an odd trim or size is ignored", () => {
    const d = of("asset", { kind: "video", status: "ready", path: "c:/a.mp4", width: 0, height: 5, trim: { inSec: 5, outSec: 2 }, avgColor: "" });
    expect(d).toMatchObject({ avgColor: CARD_FALLBACK_COLOR, aspect: null, trim: null });
  });

  it("is memoised per data object (the same answer object while the data is the same)", () => {
    const data = { status: "ready", blobKey: "genimg:1" };
    const a = cardMediaOf({ id: "m", type: "genImage", data });
    expect(cardMediaOf({ id: "m", type: "genImage", data })).toBe(a);
    expect(cardMediaOf({ id: "m", type: "genImage", data: { ...data } })).not.toBe(a);
    expect(cardMediaOf({ id: "other", type: "genImage", data })).not.toBe(a);
  });
});
