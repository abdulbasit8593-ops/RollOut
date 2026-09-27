/**
 * FP1-2 — the fullscreen's pure parts: the sibling ring the arrow keys walk
 * (a batch by seq, else every displayable node in canvas order, wrapping)
 * and the rebindable toggle key (Shift+F — plain F was taken twice).
 */
import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { fullscreenRing, stepFullscreen } from "../src/media/fullscreenNav";
import { KEY_ACTIONS, keyOf, matchesKey } from "../src/shortcuts/keymap";
import "../src/canvas/nodeManifests"; // isDisplayable is manifest-driven since the review round — the ring needs the core manifests, as the app always has them

const at = { x: 0, y: 0 };
// displayable = usable media (isMediaReady, the status standard R5): a card names its bytes — a status word alone never made a card showable
const card = (id: string, batchId: string, seq: number, status = "ready"): Node => ({ id, type: "genImage", position: at, data: { status, genId: "g", batchId, seq, name: id, blobKey: `genimg:${id}` } });
const asset = (id: string, status = "ready"): Node => ({ id, type: "asset", position: at, data: { kind: "video", status, name: id, path: `C:/${id}.mp4` } });
const gen: Node = { id: "gen", type: "flow.imageGen", position: at, data: { prompt: "p" } };

describe("fullscreenRing / stepFullscreen", () => {
  it("a result card walks its BATCH by seq (a queued sibling is skipped), wrapping both ways", () => {
    const nodes = [gen, card("c3", "b1", 3), card("c1", "b1", 1), card("q", "b1", 4, "queued"), card("c2", "b1", 2), card("other", "b2", 1), asset("a")];
    expect(fullscreenRing(nodes, "c2")).toEqual(["c1", "c2", "c3"]);
    expect(stepFullscreen(nodes, "c2", 1)).toBe("c3");
    expect(stepFullscreen(nodes, "c3", 1)).toBe("c1"); // wraps
    expect(stepFullscreen(nodes, "c1", -1)).toBe("c3");
  });

  it("a lone card, an asset, a batch of one or a batch whose siblings are all still generating walks every displayable node in canvas order; nothing to step to answers null", () => {
    const nodes = [gen, asset("a"), card("solo", "b9", 1), asset("b", "processing"), asset("c")];
    expect(fullscreenRing(nodes, "solo")).toEqual(["a", "solo", "c"]); // the processing asset is not displayable
    expect(fullscreenRing([card("c1", "b1", 1), card("c2", "b1", 2, "queued"), asset("z")], "c1")).toEqual(["c1", "z"]); // the batch collapsed to one displayable card → the global ring
    expect(stepFullscreen(nodes, "a", -1)).toBe("c");
    expect(stepFullscreen([gen, asset("only")], "only", 1)).toBeNull();
    expect(stepFullscreen(nodes, "ghost", 1)).toBeNull();
    expect(fullscreenRing(nodes, "gen")).toEqual(["a", "solo", "c"]); // a generator is never in the ring, but asking from it is harmless
  });
});

describe("the fullscreen toggle key", () => {
  it("is a rebindable KEY_ACTION defaulting to Shift+F and matches only that chord", () => {
    expect(KEY_ACTIONS.find((a) => a.id === "media.fullscreen")).toMatchObject({ def: "Shift+F" });
    expect(keyOf("media.fullscreen")).toBe("Shift+F");
    const ev = (key: string, shift: boolean) => ({ key, ctrlKey: false, metaKey: false, shiftKey: shift, altKey: false });
    expect(matchesKey(ev("F", true), "media.fullscreen")).toBe(true);
    expect(matchesKey(ev("f", false), "media.fullscreen")).toBe(false); // plain F stays "fit everything"
    expect(matchesKey(ev("F", false), "editor.screenshot")).toBe(false); // FP3-1: the screenshot moved to Shift+S (plain F is "fit everything" on the canvas)
    expect(keyOf("editor.screenshot")).toBe("Shift+S");
  });
});
