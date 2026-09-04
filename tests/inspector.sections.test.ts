/**
 * FP1-2 — the Inspector registries: sections match by appliesTo (nodeTypes /
 * dataTypes decided from the MANIFEST / predicate — an OR), sort by tab, order
 * then title, refuse duplicates and nonsense, and a plugin's sections die
 * with it.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import type { PluginManifest } from "../src/kernel/protocol/manifests";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";
import { getNodeType, type NodeLike } from "../src/kernel/registry/nodeTypes";
import {
  listAdjustTabs,
  listInspectorSections,
  mediaTypeOf,
  registerAdjustTab,
  registerInspectorSection,
  resetInspectorSections,
  sectionsFor,
  subscribeInspectorSections,
} from "../src/kernel/registry/inspectorSections";
import "../src/canvas/nodeManifests"; // the four core manifests (asset / results / text); tests/setup.ts armed the flow.* generators

const n = (id: string, type: string, data: Record<string, unknown> = {}): NodeLike => ({ id, type, data });
const imageAsset = n("a1", "asset", { kind: "image", name: "a.png" });
const videoAsset = n("a2", "asset", { kind: "video", name: "b.mp4" });
const kindless = n("a3", "asset", { name: "x" });
const imageCard = n("r1", "genImage", { genId: "g1", seq: 1 });
const videoCard = n("r2", "genVideo", { genId: "g2", seq: 1 });
const imageGen = n("g1", "flow.imageGen", { prompt: "p" });
const videoGen = n("g2", "flow.videoGen", { prompt: "p" });
const legacyGen = n("g3", "imageGen", { prompt: "p" }); // a node still carrying the v6 ALIAS as its type (a pasted pre-migration payload)
const note = n("t1", "text", { text: "hi" });
const foreign = n("w1", "weather.forecast", {});

beforeEach(() => resetInspectorSections());

describe("mediaTypeOf — decided from the manifest, never a type literal", () => {
  it("assets answer by data.kind, result cards by their out port, generators (kernel-owned out port) and notes are not media", () => {
    // guard: the generator manifests ARE armed and their out port IS kernel-owned — that, not a missing manifest, is why they are not media
    expect(getNodeType("flow.videoGen")?.ports.some((p) => p.direction === "out" && p.system)).toBe(true);
    expect(getNodeType("flow.imageGen")?.ports.some((p) => p.direction === "out" && p.system)).toBe(true);
    expect(mediaTypeOf(imageAsset)).toBe("image");
    expect(mediaTypeOf(videoAsset)).toBe("video");
    expect(mediaTypeOf(kindless)).toBeNull(); // an unresolved union is not media
    expect(mediaTypeOf(imageCard)).toBe("image");
    expect(mediaTypeOf(videoCard)).toBe("video");
    expect(mediaTypeOf(imageGen)).toBeNull();
    expect(mediaTypeOf(videoGen)).toBeNull();
    expect(mediaTypeOf(legacyGen)).toBeNull(); // the alias resolves to the same (non-media) manifest
    expect(mediaTypeOf(note)).toBeNull();
    expect(mediaTypeOf(foreign)).toBeNull(); // no manifest, no answer
  });
});

describe("registerInspectorSection / sectionsFor", () => {
  it("dataTypes: a video-only section shows on video cards and video assets only; media = image or video", () => {
    registerInspectorSection({ id: "trim-speed", tab: "edit", order: 0, appliesTo: { dataTypes: ["video"] }, title: "Trim & speed", component: {} });
    registerInspectorSection({ id: "adjust", tab: "edit", order: 10, appliesTo: { dataTypes: ["media"] }, title: "Adjust", component: {} });
    const ids = (node: NodeLike) => sectionsFor(node, "edit").map((s) => s.id);
    expect(ids(videoCard)).toEqual(["trim-speed", "adjust"]);
    expect(ids(videoAsset)).toEqual(["trim-speed", "adjust"]);
    expect(ids(imageCard)).toEqual(["adjust"]);
    expect(ids(imageAsset)).toEqual(["adjust"]);
    expect(ids(imageGen)).toEqual([]);
    expect(ids(note)).toEqual([]);
    expect(sectionsFor(videoCard, "details")).toEqual([]); // the other tab is empty
  });

  it("nodeTypes (aliases resolve on BOTH sides), predicate (() => true = everything), and the criteria are an OR; sorted by order then title", () => {
    registerInspectorSection({ id: "provenance", tab: "details", order: 10, appliesTo: { nodeTypes: ["genImage", "genVideo"] }, title: "Provenance", component: {} });
    registerInspectorSection({ id: "name-info", tab: "details", order: 0, appliesTo: { predicate: () => true }, title: "Name & info", component: {} });
    registerInspectorSection({ id: "legacy", tab: "details", order: 5, appliesTo: { nodeTypes: ["imageGen"] }, title: "Legacy id", component: {} }); // the v6 alias in the DECLARATION
    registerInspectorSection({ id: "gen-only", tab: "details", order: 6, appliesTo: { nodeTypes: ["flow.imageGen"] }, title: "Canonical", component: {} });
    registerInspectorSection({ id: "either", tab: "details", order: 20, appliesTo: { nodeTypes: ["text"], dataTypes: ["video"] }, title: "Either", component: {} });
    registerInspectorSection({
      id: "boom",
      tab: "details",
      order: 30,
      appliesTo: {
        predicate: () => {
          throw new Error("x");
        },
      },
      title: "Boom",
      component: {},
    });
    const ids = (node: NodeLike) => sectionsFor(node, "details").map((s) => s.id);
    expect(ids(imageGen)).toEqual(["name-info", "legacy", "gen-only"]); // "imageGen" resolved to flow.imageGen
    expect(ids(legacyGen)).toEqual(["name-info", "legacy", "gen-only"]); // and an alias-typed NODE matches the canonical declaration
    expect(ids(imageCard)).toEqual(["name-info", "provenance"]);
    expect(ids(videoCard)).toEqual(["name-info", "provenance", "either"]);
    expect(ids(note)).toEqual(["name-info", "either"]);
    expect(ids(foreign)).toEqual(["name-info"]); // a throwing predicate hides ITS section, nothing else…
    expect(ids(foreign)).toEqual(["name-info"]); // …every time — nothing is cached or poisoned
    expect(listInspectorSections().map((s) => s.id)).toEqual(["name-info", "legacy", "gen-only", "provenance", "either", "boom"]); // still REGISTERED, merely hidden
  });

  it("equal orders break the tie by title; an omitted order is 100; tabs list details before edit", () => {
    registerInspectorSection({ id: "zebra", tab: "edit", order: 5, appliesTo: { predicate: () => true }, title: "Alpha", component: {} });
    registerInspectorSection({ id: "alpha", tab: "edit", order: 5, appliesTo: { predicate: () => true }, title: "Zebra", component: {} });
    registerInspectorSection({ id: "late", tab: "edit", appliesTo: { predicate: () => true }, title: "Late", component: {} });
    registerInspectorSection({ id: "thirty", tab: "edit", order: 30, appliesTo: { predicate: () => true }, title: "Thirty", component: {} });
    registerInspectorSection({ id: "det", tab: "details", order: 999, appliesTo: { predicate: () => true }, title: "Det", component: {} });
    expect(listInspectorSections().find((s) => s.id === "late")?.order).toBe(100);
    expect(listInspectorSections().map((s) => s.id)).toEqual(["det", "zebra", "alpha", "thirty", "late"]);
  });

  it("refuses a bad id, a bad tab, a section that applies to nothing, and a duplicate id; the disposer is idempotent; subscribers hear both registries until off()", () => {
    const base = { tab: "edit" as const, appliesTo: { predicate: () => true }, title: "x", component: {} };
    expect(() => registerInspectorSection({ ...base, id: "Bad Id" })).toThrow(/invalid/);
    expect(() => registerInspectorSection({ ...base, id: "ok", tab: "grade" as never })).toThrow(/names tab/);
    expect(() => registerInspectorSection({ ...base, id: "ok", appliesTo: {} })).toThrow(/applies to nothing/);
    let fired = 0;
    const off = subscribeInspectorSections(() => fired++);
    const dispose = registerInspectorSection({ ...base, id: "ok" });
    expect(() => registerInspectorSection({ ...base, id: "ok" })).toThrow(/already exists/);
    dispose();
    dispose();
    expect(listInspectorSections()).toEqual([]);
    registerAdjustTab({ id: "basic", title: "Basic", order: 0, component: {} });
    expect(fired).toBe(3); // register, dispose, adjust tab
    off();
    registerAdjustTab({ id: "hsl", title: "HSL", order: 1, component: {} });
    expect(fired).toBe(3); // unsubscribed
  });
});

describe("adjust tabs", () => {
  it("list in order; a bad id and duplicates refused; the disposer removes; only what was registered renders", () => {
    registerAdjustTab({ id: "hsl", title: "HSL", order: 10, component: {} });
    const dispose = registerAdjustTab({ id: "basic", title: "Basic", order: 0, component: {} });
    expect(listAdjustTabs().map((t) => t.id)).toEqual(["basic", "hsl"]);
    expect(() => registerAdjustTab({ id: "basic", title: "Again", component: {} })).toThrow(/already exists/);
    expect(() => registerAdjustTab({ id: "Not Kebab", title: "x", component: {} })).toThrow(/invalid/);
    expect(listAdjustTabs().every((t) => t.pluginId === "core")).toBe(true);
    dispose();
    dispose();
    expect(listAdjustTabs().map((t) => t.id)).toEqual(["hsl"]);
  });
});

describe("the SDK door: ctx.inspectorSections.add + the manifest declaration", () => {
  const WEATHER: PluginManifest = {
    id: "weather-gen",
    namespace: "weatherGen",
    name: "Weather",
    version: "0.1.0",
    apiVersion: 1,
    contributes: { inspectorSections: [{ id: "forecast", tab: "details", title: "Forecast", order: 30 }] },
  };

  it("a plugin section is listed with its pluginId and vanishes on deactivate; the manifest key validates", async () => {
    expect(parsePluginManifest(WEATHER).ok).toBe(true);
    expect(parsePluginManifest({ ...WEATHER, contributes: { inspectorSections: [{ id: "forecast", tab: "grade", title: "x" }] } } as never).ok).toBe(false);
    const bus = createCommandBus();
    const hub = createEventHub();
    const runs = createRunRegistry({ hub });
    const host = createPluginHost({
      bus,
      hub,
      runs,
      media: createMediaService(),
      settings: createSettingsService(),
      kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    host.register(WEATHER, (ctx) => {
      ctx.inspectorSections.add({ id: "forecast", tab: "details", order: 30, appliesTo: { nodeTypes: ["weather.forecast"] }, title: "Forecast", component: {} });
    });
    await host.activateAll();
    expect(listInspectorSections()).toMatchObject([{ id: "forecast", pluginId: "weather-gen", order: 30 }]);
    expect(sectionsFor(foreign, "details").map((s) => s.id)).toEqual(["forecast"]);
    await host.deactivate("weather-gen");
    expect(listInspectorSections()).toEqual([]);
  });
});
