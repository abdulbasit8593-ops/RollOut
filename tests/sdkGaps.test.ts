/**
 * FP1-6 — the SDK gaps closed for the Library conversion (spec 6.1), each
 * through the REAL plugin host: ctx.project (current + onChange from the
 * injected projects seam, disposed on deactivate), ctx.databases.open (a
 * namespaced idb wrapper on the factory-reset list, closed on deactivate),
 * ctx.media.useUrl (the injected hook; null on a bare host), and the sugar
 * ctx.inspector.registerSection / ctx.sidebar.registerPanel. Plus the SDK
 * global for installed bundles carrying useMediaUrl.
 *
 * Media S10 adds the card media standard to the SDK: ctx.media.usePicture /
 * usePeaks (the scheduler's hooks, the owner namespaced by the plugin id),
 * ctx.nodeFacts.register (per-node facts on the graph index, namespaced,
 * disposed on deactivate) and BCV.CardPicture / CardMedia / CardWave with
 * cardMediaOf / cardMediaFrom.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createPluginHost } from "../src/kernel/plugins/host";
import type { PluginContext } from "../src/kernel/plugins/context";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { allDatabases, registeredDbClosers } from "../src/kernel/services/databases";
import { listSidebarPanels } from "../src/kernel/registry/ui";
import { listInspectorSections } from "../src/kernel/registry/inspectorSections";
import type { PluginManifest } from "../src/kernel/protocol/manifests";
import { installSdkGlobal } from "../src/plugins/sdkGlobal";

const WEATHER: PluginManifest = { id: "weather", namespace: "weather", name: "Weather", version: "1.0.0", apiVersion: 1, contributes: {} };

function makeHost(opts: { useUrl?: boolean; project?: boolean } = {}) {
  const bus = createCommandBus();
  const hub = createEventHub();
  let current: string | null = "p1";
  const subs = new Set<() => void>();
  const host = createPluginHost({
    bus,
    hub,
    runs: createRunRegistry({ hub }),
    media: opts.useUrl ? { ...createMediaService(), useUrl: (h) => (h ? `url-for-${h.src}` : null) } : createMediaService(),
    project: opts.project ? { current: () => current, subscribe: (cb) => (subs.add(cb), () => void subs.delete(cb)) } : undefined,
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  const setProject = (id: string | null) => {
    current = id;
    for (const cb of [...subs]) cb();
  };
  return { host, setProject, subs };
}

describe("ctx.project", () => {
  it("answers the open project and its changes; the listener dies with the plugin; a host without a projects seam answers null", async () => {
    const { host, setProject, subs } = makeHost({ project: true });
    let ctx: PluginContext | null = null;
    const seen: (string | null)[] = [];
    host.register(WEATHER, (c) => {
      ctx = c;
      c.project.onChange((id) => seen.push(id));
    });
    await host.activateAll();
    expect(ctx!.project.current()).toBe("p1");
    setProject("p2");
    expect(seen).toEqual(["p2"]);
    expect(ctx!.project.current()).toBe("p2");
    await host.setEnabled("weather", false);
    expect(subs.size).toBe(0); // disposed
    setProject("p3");
    expect(seen).toEqual(["p2"]);
    const bare = makeHost();
    let ctx2: PluginContext | null = null;
    bare.host.register(WEATHER, (c) => void (ctx2 = c));
    await bare.host.activateAll();
    expect(ctx2!.project.current()).toBeNull();
    expect(() => ctx2!.project.onChange(() => {})).not.toThrow();
  });
});

describe("ctx.databases.open", () => {
  it("refuses a name outside broll-<pluginId>, opens a namespaced store with a working round trip, joins the factory-reset list, and closes on deactivate", async () => {
    const { host } = makeHost();
    let ctx: PluginContext | null = null;
    host.register(WEATHER, (c) => void (ctx = c));
    await host.activateAll();
    await expect(ctx!.databases.open("broll-library", { version: 1, stores: { kv: {} } })).rejects.toMatchObject({ code: "REJECTED" });
    const db = await ctx!.databases.open("broll-weather-cache", { version: 1, stores: { kv: {}, rows: { keyPath: "id", indexes: { byCity: "city" } } } });
    expect(db.name).toBe("broll-weather-cache");
    await db.put("kv", { temp: 31 }, "lahore");
    await db.put("rows", { id: "r1", city: "Lahore" });
    await db.put("rows", { id: "r2", city: "Karachi" });
    expect(await db.get("kv", "lahore")).toEqual({ temp: 31 });
    expect(await db.count("rows")).toBe(2);
    expect((await db.getAll<{ id: string }>("rows")).map((r) => r.id).sort()).toEqual(["r1", "r2"]);
    await db.delete("rows", "r1");
    expect(await db.count("rows")).toBe(1);
    await db.clear("rows");
    expect(await db.count("rows")).toBe(0);
    expect(allDatabases()).toContain("broll-weather-cache"); // a factory reset wipes it
    expect(registeredDbClosers()).toContain("broll-weather-cache");
    await host.setEnabled("weather", false);
    await expect(db.put("kv", 1, "after-close")).rejects.toBeTruthy(); // closed with the plugin
    expect(allDatabases()).toContain("broll-weather-cache"); // …but a reset still deletes it
  });
});

describe("ctx.media.useUrl + the sugar registrations + the SDK global", () => {
  it("useUrl is the injected hook (null on a bare host); inspector.registerSection / sidebar.registerPanel register under the plugin id and leave with it", async () => {
    const { host } = makeHost({ useUrl: true });
    let ctx: PluginContext | null = null;
    host.register(WEATHER, (c) => {
      ctx = c;
      c.inspector.registerSection({ id: "weather-forecast", tab: "details", title: "Forecast", appliesTo: { predicate: () => true }, component: () => null });
      c.sidebar.registerPanel({ id: "weather", title: "Weather", icon: "Layers", order: 30, component: () => null });
    });
    await host.activateAll();
    expect(ctx!.media.useUrl({ src: "blob", key: "poster:x" })).toBe("url-for-blob");
    expect(ctx!.media.useUrl(null)).toBeNull();
    expect(listInspectorSections().find((s) => s.id === "weather-forecast")?.pluginId).toBe("weather");
    expect(listSidebarPanels().find((p) => p.id === "weather")?.pluginId).toBe("weather");
    await host.setEnabled("weather", false);
    expect(listInspectorSections().some((s) => s.id === "weather-forecast")).toBe(false);
    expect(listSidebarPanels().some((p) => p.id === "weather")).toBe(false);
    const bare = makeHost();
    let ctx2: PluginContext | null = null;
    bare.host.register(WEATHER, (c) => void (ctx2 = c));
    await bare.host.activateAll();
    expect(ctx2!.media.useUrl({ src: "blob", key: "poster:x" })).toBeNull();
    installSdkGlobal();
    expect(typeof globalThis.BCV?.useMediaUrl).toBe("function");
    expect(typeof globalThis.BCV?.useNodeStatus).toBe("function"); // the node status standard: one card's status, read per node
  });
});

describe("media S10: ctx.media.usePicture / usePeaks, ctx.nodeFacts and the card media layer on BCV", () => {
  it("usePicture / usePeaks are the injected hooks with the owner namespaced by the plugin id; a bare host answers pending / null", async () => {
    const bus = createCommandBus();
    const hub = createEventHub();
    const seen: { key: string | null; o: Record<string, unknown> }[] = [];
    const peaks = new Float32Array([0.5]);
    const host = createPluginHost({
      bus,
      hub,
      runs: createRunRegistry({ hub }),
      media: {
        ...createMediaService(),
        usePicture: (key, o) => (seen.push({ key, o: o as unknown as Record<string, unknown> }), { url: key ? `url:${key}` : null, state: "ready" }),
        usePeaks: (h, o) => (seen.push({ key: h ? h.src : null, o: o as unknown as Record<string, unknown> }), peaks),
      },
      settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    let ctx: PluginContext | null = null;
    host.register(WEATHER, (c) => void (ctx = c));
    await host.activateAll();
    expect(ctx!.media.usePicture("poster:x", { owner: "tile:1", tier: "thumb", priority: 2 })).toEqual({ url: "url:poster:x", state: "ready" });
    expect(seen[0]).toEqual({ key: "poster:x", o: { owner: "weather:tile:1", tier: "thumb", priority: 2 } }); // never a bare id: a plugin cannot replace a card's need
    expect(ctx!.media.usePeaks({ src: "blob", key: "genvid:1" }, { owner: "wave:1" })).toBe(peaks);
    expect(seen[1].o.owner).toBe("weather:wave:1");
    const bare = makeHost();
    let ctx2: PluginContext | null = null;
    bare.host.register(WEATHER, (c) => void (ctx2 = c));
    await bare.host.activateAll();
    expect(ctx2!.media.usePicture("poster:x", { owner: "t" })).toEqual({ url: null, state: "pending" });
    expect(ctx2!.media.usePeaks({ src: "blob", key: "k" }, { owner: "w" })).toBeNull();
  });

  it("ctx.nodeFacts.register goes to the injected registry, refuses an id outside the namespace, and leaves with the plugin", async () => {
    const bus = createCommandBus();
    const hub = createEventHub();
    const live = new Set<string>();
    const host = createPluginHost({
      bus,
      hub,
      runs: createRunRegistry({ hub }),
      media: createMediaService(),
      settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {},
      toast: () => {},
      blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
      nodeFacts: {
        register: (p) => {
          live.add(p.id);
          return () => void live.delete(p.id);
        },
      },
    });
    let ctx: PluginContext | null = null;
    host.register(WEATHER, (c) => void (ctx = c));
    await host.activateAll();
    const provider = { types: ["weather.card"], subscribe: () => () => {}, get: () => ({ temp: 31 }) };
    expect(() => ctx!.nodeFacts.register({ ...provider, id: "seq.summary" })).toThrow(/must start with "weather\."/);
    const off = ctx!.nodeFacts.register({ ...provider, id: "weather.forecast" });
    expect([...live]).toEqual(["weather.forecast"]);
    off();
    expect(live.size).toBe(0);
    ctx!.nodeFacts.register({ ...provider, id: "weather.forecast" });
    await host.setEnabled("weather", false);
    expect(live.size).toBe(0); // disposed on deactivate
  });

  it("the SDK global carries the card media layer and its two describers", () => {
    installSdkGlobal();
    for (const k of ["CardPicture", "CardMedia", "CardWave", "cardMediaOf", "cardMediaFrom"] as const) expect(typeof globalThis.BCV?.[k], k).toBe("function");
    expect(Object.isFrozen(globalThis.BCV)).toBe(true);
  });
});
