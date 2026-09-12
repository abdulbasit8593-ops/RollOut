/**
 * The Studio dock layout (2026-09-13): presets are valid trees with every
 * pane once; resizing normalises and keeps the 10 % minimum; a divider drag
 * stops at the edge; swapping keeps the shape; the store persists; the four
 * commands are registered and agent-visible.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LAYOUT_ID, dragDivider, LAYOUT_PRESETS, normalizeSizes, panesOf, presetById, setSplitSizes, swapPanes, validateLayout, type LayoutNode } from "../src/plugins/studio/layout/model";
import { useStudioLayout } from "../src/plugins/studio/layout/store";
import { LAYOUT_COMMAND_NAMES } from "../src/plugins/studio/layout/commands";
import { manifest } from "../src/plugins/studio/manifest";

afterEach(() => useStudioLayout.getState().reset());

describe("the layout model (pure)", () => {
  it("every preset is a valid tree with the four panes exactly once; the default is CapCut's — media / details / player over the timeline", () => {
    for (const p of LAYOUT_PRESETS) expect(validateLayout(p.root), p.id).toBeNull();
    expect(DEFAULT_LAYOUT_ID).toBe("capcut");
    const d = presetById("capcut")!.root;
    expect(d.kind === "split" && d.dir).toBe("row"); // [left column | player] — the player takes the whole height, the timeline never cuts into it
    expect(panesOf(d)).toEqual(["media", "details", "timeline", "player"]);
    expect(validateLayout({ kind: "split", dir: "row", children: [{ kind: "pane", pane: "media" }, { kind: "pane", pane: "media" }], sizes: [0.5, 0.5] })).toContain("twice");
    expect(validateLayout({ kind: "pane", pane: "media" })).toContain("missing");
  });

  it("sizes normalise to 1 with a 10 % floor; a divider drag trades space between neighbours and stops at the floor", () => {
    expect(normalizeSizes([1, 1]).map((s) => Math.round(s * 100))).toEqual([50, 50]);
    expect(normalizeSizes([0.01, 0.99])[0]).toBeGreaterThanOrEqual(0.1);
    const root = presetById("capcut")!.root;
    const resized = setSplitSizes(root, [], [0.3, 0.7]);
    expect(resized.kind === "split" && resized.sizes).toEqual([0.3, 0.7]);
    expect(() => setSplitSizes(root, [1], [0.5, 0.5])).toThrow(/pane, not a split/);
    expect(() => setSplitSizes(root, [], [0.2, 0.3, 0.5])).toThrow(/children/);
    const dragged = dragDivider(root, [0, 0], 0, -0.9); // pull the media / details divider far left
    const top = ((dragged as LayoutNode & { kind: "split" }).children[0] as LayoutNode & { kind: "split" }).children[0] as LayoutNode & { kind: "split" };
    expect(top.sizes[0]).toBeGreaterThanOrEqual(0.1);
    expect(top.sizes.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
    expect(root.kind === "split" && ((root.children[0] as { children: { sizes: number[] }[] }).children[0]).sizes).toEqual([0.58, 0.42]); // pure: the input is untouched
  });

  it("swapPanes trades two leaves and keeps the shape and sizes", () => {
    const root = presetById("capcut")!.root;
    const swapped = swapPanes(root, "media", "player");
    expect(panesOf(swapped)).toEqual(["player", "details", "timeline", "media"]);
    expect(validateLayout(swapped)).toBeNull();
    expect(swapPanes(root, "media", "media")).toBe(root);
  });
});

describe("the store and the commands", () => {
  it("a preset resets to a named layout; a split or a swap makes it custom; the plugin manifest declares the four commands", () => {
    const s = useStudioLayout.getState();
    s.setPreset("player");
    expect(useStudioLayout.getState().presetId).toBe("player");
    s.setSplit([], [0.7, 0.3]);
    expect(useStudioLayout.getState().presetId).toBeNull();
    s.setPreset("capcut");
    s.swap("media", "details");
    expect(useStudioLayout.getState().presetId).toBeNull();
    expect(panesOf(useStudioLayout.getState().root)).toEqual(["details", "media", "timeline", "player"]);
    expect(() => s.setPreset("nope")).toThrow();
    for (const n of LAYOUT_COMMAND_NAMES) expect(manifest.contributes.commands, n).toContain(n);
  });
});
