/**
 * FP1-2 — the Inspector's registrations: the core panel sits in canvas-right,
 * the five core sections match the nodes the spec names (by appliesTo, never
 * by a type check in the panel), and the adjust strip holds the two
 * placeholder tabs until FP1-3.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import "../src/inspector/register";
import "../src/canvas/nodeManifests";
import { listPanels } from "../src/kernel/registry/ui";
import { listAdjustTabs, listInspectorSections, sectionsFor } from "../src/kernel/registry/inspectorSections";
import type { NodeLike } from "../src/kernel/registry/nodeTypes";

const n = (id: string, type: string, data: Record<string, unknown> = {}): NodeLike => ({ id, type, data });
const ids = (node: NodeLike, tab: "edit" | "details" | "adjust") => sectionsFor(node, tab).map((s) => s.id);

describe("the Inspector's registrations", () => {
  it("the core panel is in canvas-right under pluginId core", () => {
    expect(listPanels("canvas-right")).toMatchObject([{ id: "inspector", pluginId: "core" }]);
  });

  it("four core sections, all core, in the spec's tabs and orders (the fifth, Details / Library, is the Library PLUGIN's since FP1-6 — tests/library.plugin.test.ts)", () => {
    // the registry lists by tab (alphabetical: details before edit), then order
    expect(listInspectorSections().map((s) => [s.id, s.tab, s.order])).toEqual([
      ["adjust", "adjust", 0], // FP3-1: the grade lives in the Adjust panel (its own registry tab), left of the preview
      ["name-info", "details", 0],
      ["provenance", "details", 10],
      ["trim-speed", "edit", 0],
    ]);
    expect(listInspectorSections().every((s) => s.pluginId === "core")).toBe(true);
  });

  it("Edit: trim-speed is video only, adjust is any media; Details: name-info is everything, provenance is result cards (library-meta joins from the plugin)", () => {
    const videoCard = n("v", "genVideo", { status: "ready", genId: "g", batchId: "b", seq: 1 });
    const imageCard = n("i", "genImage", { status: "ready", genId: "g", batchId: "b", seq: 1 });
    const videoAsset = n("a", "asset", { kind: "video", status: "ready" });
    const imageAsset = n("p", "asset", { kind: "image", status: "ready" });
    const gen = n("g", "flow.videoGen", { prompt: "p" });
    const note = n("t", "text", { text: "hi" });
    const foreign = n("w", "weather.forecast", {});
    expect(ids(videoCard, "edit")).toEqual(["trim-speed"]);
    expect(ids(videoAsset, "edit")).toEqual(["trim-speed"]);
    expect(ids(imageCard, "edit")).toEqual([]);
    expect(ids(imageAsset, "edit")).toEqual([]);
    // FP3-1: the Adjust panel's tab — any media, never a generator or a note
    expect(ids(videoCard, "adjust")).toEqual(["adjust"]);
    expect(ids(imageAsset, "adjust")).toEqual(["adjust"]);
    expect(ids(gen, "adjust")).toEqual([]);
    expect(ids(gen, "edit")).toEqual([]);
    expect(ids(note, "edit")).toEqual([]);
    expect(ids(videoCard, "details")).toEqual(["name-info", "provenance"]);
    expect(ids(imageCard, "details")).toEqual(["name-info", "provenance"]);
    expect(ids(videoAsset, "details")).toEqual(["name-info"]);
    expect(ids(gen, "details")).toEqual(["name-info"]);
    expect(ids(note, "details")).toEqual(["name-info"]);
    expect(ids(foreign, "details")).toEqual(["name-info"]); // a plugin's type still gets the universal section
  });

  it("the adjust strip holds Basic and HSL placeholders in order — only registered tabs render", () => {
    expect(listAdjustTabs().map((t) => t.id)).toEqual(["basic", "hsl"]);
  });
});
