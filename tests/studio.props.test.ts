/**
 * Per-property copy / paste and the clip grade (2026-09-17): the properties
 * clipboard's pure rules (merge, every property of a clip, what a clip can
 * take), setClipProps with a grade patch (merged, identity cleared, audio
 * refused), and the reset-group patch from the schema.
 */
import { describe, expect, it } from "vitest";
import type { MediaHandle } from "../src/kernel/protocol/media";
import { DEFAULT_SETTINGS, IDENTITY_TRANSFORM, findClip, type Clip, type ClipKind, type TimelineDoc, type Track } from "../src/plugins/studio/timeline/model";
import { TimelineOpError, setClipProps } from "../src/plugins/studio/timeline/ops";
import { allPropsOf, applicablePatch, mergePatches, usePropClipboard } from "../src/plugins/studio/timeline/propClipboard";
import { resetGroupPatch } from "../src/plugins/studio/timeline/ClipAdjust";
import { defaultAdjust } from "../src/media/grade/schema";

const H: MediaHandle = { src: "blob", key: "genvid:n1" };
const mk = (kind: ClipKind, id: string, extra: Partial<Clip> = {}): Clip => ({ id, kind, name: id, startSec: 0, inSec: 0, outSec: 4, speed: 1, volume: 1, muted: false, opacity: 1, transform: { ...IDENTITY_TRANSFORM }, enabled: true, keyframes: [], handle: H, sourceDurationSec: 10, ...extra });
const trk = (id: string, kind: Track["kind"], clips: Clip[], extra: Partial<Track> = {}): Track => ({ id, kind, name: id, muted: false, hidden: false, locked: false, clips, ...extra });
const D = (tracks: Track[]): TimelineDoc => ({ schemaVersion: 2, id: "t", projectId: "p", name: "T", fps: 30, width: 1080, height: 1920, tracks, markers: [], settings: { ...DEFAULT_SETTINGS }, createdAt: 0, updatedAt: 0 });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
    return undefined;
  } catch (e) {
    return e instanceof TimelineOpError ? e.code : "?";
  }
};

describe("the properties clipboard", () => {
  it("merges copies in order (a later copy of the same field wins; transforms and grades deep-merge; a cleared grade stays cleared)", () => {
    const merged = mergePatches([
      { label: "Speed", patch: { speed: 2 } },
      { label: "Transform › X", patch: { transform: { x: 0.1 } } },
      { label: "Transform › Scale", patch: { transform: { scale: 1.5 } } },
      { label: "Grade › Temp", patch: { adjust: { color: { temp: 20 } } } },
      { label: "Grade › Exposure", patch: { adjust: { lightness: { exposure: -10 } } } },
      { label: "Speed", patch: { speed: 0.5 } },
    ]);
    expect(merged.speed).toBe(0.5);
    expect(merged.transform).toEqual({ x: 0.1, scale: 1.5 });
    expect(merged.adjust).toMatchObject({ color: { temp: 20 }, lightness: { exposure: -10 } });
    expect(mergePatches([{ label: "Grade", patch: { adjust: { color: { temp: 20 } } } }, { label: "Grade", patch: { adjust: null } }]).adjust).toBeNull();
  });
  it("allPropsOf lists what a clip kind has; applicablePatch drops what a kind cannot take", () => {
    const video = mk("video", "v", { speed: 2, adjust: { ...defaultAdjust(), color: { temp: 30, tint: 0, saturation: 0 } } });
    expect(allPropsOf(video).map((i) => i.label)).toEqual(["Speed", "Volume", "Opacity", "Transform", "Transition in", "Grade"]);
    expect(allPropsOf(mk("image", "i")).map((i) => i.label)).toEqual(["Opacity", "Transform", "Transition in", "Grade"]);
    expect(allPropsOf(mk("audio", "a")).map((i) => i.label)).toEqual(["Speed", "Volume"]);
    const patch = mergePatches(allPropsOf(video));
    expect(applicablePatch(mk("image", "i"), patch)).not.toHaveProperty("speed");
    expect(applicablePatch(mk("audio", "a"), patch)).not.toHaveProperty("adjust");
    expect(applicablePatch(mk("audio", "a"), patch)).toHaveProperty("speed", 2);
  });
  it("the store adds and replaces by label, and clears", () => {
    usePropClipboard.getState().clear();
    usePropClipboard.getState().add([{ label: "Speed", patch: { speed: 2 } }]);
    usePropClipboard.getState().add([{ label: "Speed", patch: { speed: 3 } }, { label: "Opacity", patch: { opacity: 0.5 } }]);
    expect(usePropClipboard.getState().items.map((i) => [i.label, i.patch])).toEqual([
      ["Speed", { speed: 3 }],
      ["Opacity", { opacity: 0.5 }],
    ]);
    usePropClipboard.getState().clear();
    expect(usePropClipboard.getState().items).toEqual([]);
  });
});

describe("a clip's grade", () => {
  it("setClipProps merges a deep patch over the clip's grade, clears it when it comes back to identity or with null, refuses audio", () => {
    const doc = D([trk("main", "video", [mk("video", "v"), mk("audio", "a")], { main: true })]);
    const graded = setClipProps(doc, "v", { adjust: { color: { temp: 25 } } });
    expect(findClip(graded, "v")!.clip.adjust).toMatchObject({ enabled: true, color: { temp: 25, tint: 0, saturation: 0 } });
    const more = setClipProps(graded, "v", { adjust: { lightness: { exposure: -5 } } });
    expect(findClip(more, "v")!.clip.adjust).toMatchObject({ color: { temp: 25 }, lightness: { exposure: -5 } });
    const back = setClipProps(more, "v", { adjust: { color: { temp: 0 }, lightness: { exposure: 0 } } });
    expect(findClip(back, "v")!.clip.adjust).toBeUndefined(); // identity is not stored
    expect(findClip(setClipProps(more, "v", { adjust: null }), "v")!.clip.adjust).toBeUndefined();
    expect(codeOf(() => setClipProps(doc, "a", { adjust: { color: { temp: 5 } } }))).toBe("BAD_PARAMS");
    expect(codeOf(() => setClipProps(doc, "v", { adjust: { color: { temp: 500 } } }))).toBe("BAD_PARAMS");
    expect(resetGroupPatch("color")).toEqual({ color: { temp: 0, tint: 0, saturation: 0 } });
  });
});
