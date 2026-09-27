/**
 * Phase 7, P7.1 — the plugin host and the citizenship contract (I13): every
 * registration is tracked and bulk-cleaned, a failing activate is contained,
 * ctx.log/commands/events/runs stamp pluginId, executors run inside kernel runs.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub, type EventHub } from "../src/kernel/events/hub";
import { createRunRegistry, type RunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { KernelError } from "../src/kernel/protocol/errors";
import type { EventCtx, EventEnvelope } from "../src/kernel/protocol/events";
import type { PluginManifest, SettingSpec } from "../src/kernel/protocol/manifests";
import { createPluginHost, type PluginHost } from "../src/kernel/plugins/host";
import type { HostDeps, PluginContext, RunHandle, SettingsAccess } from "../src/kernel/plugins/context";
import { listOverlays, listPanels, listTabs, resetUi } from "../src/kernel/registry/ui";
import { chainOf, getSurface, registerSurface, resetSurfaces, tabSurfaceId, topModal, type Binding } from "../src/kernel/registry/surfaces";
import { listSettingsSections, resetSettingsSections } from "../src/kernel/registry/settingsSections";
import { executorFor, resetExecutors } from "../src/kernel/registry/executors";
import { getNodeType } from "../src/kernel/registry/nodeTypes";
import { activeTheme, applyTheme, listThemes, resetThemes } from "../src/kernel/registry/themes";
import "../src/canvas/dataTypes";

const flush = () => new Promise((r) => setTimeout(r, 0));

const WEATHER: PluginManifest = {
  id: "weather-gen",
  namespace: "weatherGen",
  name: "Weather",
  version: "0.1.0",
  apiVersion: 1,
  contributes: { settings: [{ key: "apiKey", type: "secret", label: "API key", description: "OpenWeather key", required: true }] },
};
const OTHER: PluginManifest = { id: "other", namespace: "other", name: "Other", version: "1.0.0", apiVersion: 1, contributes: {} };

function fakeSettings(): SettingsAccess & { specs: Record<string, SettingSpec[]>; values: Map<string, unknown>; listeners: ((p: string, k: string) => void)[] } {
  const specs: Record<string, SettingSpec[]> = {};
  const values = new Map<string, unknown>();
  const listeners: ((p: string, k: string) => void)[] = [];
  return {
    specs,
    values,
    listeners,
    registerSettings: (pid, _name, s) => void (specs[pid] = s),
    unregisterSettings: (pid) => void delete specs[pid],
    get: (pid, key) => values.get(`${pid}.${key}`) as never,
    set: async (pid, key, v) => {
      values.set(`${pid}.${key}`, v);
      for (const l of listeners) l(pid, key);
    },
    require: (pid, key) => {
      const v = values.get(`${pid}.${key}`);
      if (v === undefined) throw new KernelError("CONFIG_MISSING", `Weather needs an API key.`, `Set it in Settings → Plugins → Weather → API key. (setting: ${pid}.${key})`);
      return v as never;
    },
    onChange: (cb) => {
      listeners.push(cb);
      return () => void listeners.splice(listeners.indexOf(cb), 1);
    },
  };
}

interface Harness {
  host: PluginHost;
  hub: EventHub;
  runs: RunRegistry;
  bus: ReturnType<typeof createCommandBus>;
  logs: { level: string; tag: string; text: string; detail?: string; ctx?: EventCtx }[];
  toasts: string[];
  events: EventEnvelope[];
  components: Map<string, unknown>;
  settings: ReturnType<typeof fakeSettings>;
  blobs: Map<string, Blob>;
  /** the surfaces ctx.surfaces.activate asked the (app's) key router for */
  activated: string[];
}

function harness(opts: { now?: () => number; openCanvasId?: (() => string | null) | null } = {}): Harness {
  const bus = createCommandBus();
  const hub = createEventHub({ guardPayloads: true });
  const runs = createRunRegistry({ hub, now: opts.now });
  const logs: Harness["logs"] = [];
  const toasts: string[] = [];
  const events: EventEnvelope[] = [];
  const components = new Map<string, unknown>();
  const settings = fakeSettings();
  const blobs = new Map<string, Blob>();
  const activated: string[] = [];
  hub.on("*", (e) => events.push(e));
  bus.setHooks({ emit: (name, payload, ctx) => void hub.emit(name, payload, ctx) }); // what installBusHooks does in the app
  const deps: HostDeps = {
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings,
    kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
    log: (level, tag, text, detail, ctx) => logs.push({ level, tag, text, detail, ctx }),
    toast: (msg) => toasts.push(msg),
    blobs: { get: async (k) => blobs.get(k) ?? null, set: async (k, b) => void blobs.set(k, b), delete: async (k) => void blobs.delete(k) },
    legacyBlobPrefixes: { prompts: ["promptimg:"] },
    ...(opts.openCanvasId === null ? {} : { openCanvasId: opts.openCanvasId ?? (() => "c1") }),
    nodeComponents: {
      register: (name, comp) => {
        components.set(name, comp);
        return () => void components.delete(name);
      },
    },
    surfaces: { activate: (id) => void activated.push(id) },
  };
  return { host: createPluginHost(deps), hub, runs, bus, logs, toasts, events, components, settings, blobs, activated };
}

beforeEach(() => {
  resetUi();
  resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
  resetSettingsSections();
  resetExecutors();
  resetThemes();
});

describe("plugin host — registration, activation, containment", () => {
  it("activates in order, emits plugin.activated with pluginId, registers the settings specs at registration time", async () => {
    const h = harness();
    const order: string[] = [];
    h.host.register(WEATHER, () => void order.push("weather"));
    h.host.register(OTHER, () => void order.push("other"));
    expect(h.settings.specs["weather-gen"]).toHaveLength(1);
    expect(h.host.list().map((p) => p.status)).toEqual(["registered", "registered"]);
    await h.host.activateAll();
    await flush();
    expect(order).toEqual(["weather", "other"]);
    expect(h.host.list().map((p) => [p.manifest.id, p.status, p.trust, p.origin])).toEqual([["weather-gen", "active", "core", "bundled"], ["other", "active", "core", "bundled"]]);
    const activated = h.events.filter((e) => e.name === "plugin.activated");
    expect(activated.map((e) => e.ctx?.pluginId)).toEqual(["weather-gen", "other"]);
  });

  it("a throwing activate is contained: status failed with the error, plugin.failed + a terminal error under its channel, its partial registrations cleaned, the NEXT plugin still activates", async () => {
    const h = harness();
    h.host.register(WEATHER, (ctx) => {
      ctx.tabs.add({ id: "weather", title: "Weather", component: {} });
      throw new KernelError("CONFIG_MISSING", "Weather needs an API key.", "Set it in Settings.");
    });
    h.host.register(OTHER, () => {});
    await h.host.activateAll();
    await flush();
    const [w, o] = h.host.list();
    expect(w.status).toBe("failed");
    expect(w.error).toEqual({ code: "CONFIG_MISSING", message: "Weather needs an API key.", detail: "Set it in Settings." });
    expect(o.status).toBe("active");
    expect(listTabs()).toEqual([]); // the tab it managed to add before throwing is gone
    expect(h.events.find((e) => e.name === "plugin.failed")).toMatchObject({ ctx: { pluginId: "weather-gen" }, payload: { pluginId: "weather-gen", error: { code: "CONFIG_MISSING" } } });
    expect(h.logs.find((l) => l.level === "error")).toMatchObject({ tag: "weather-gen", ctx: { pluginId: "weather-gen" } });
  });

  it("a bad manifest or a duplicate id is refused at registration; a disabled plugin never activates", async () => {
    const h = harness();
    expect(() => h.host.register({ ...WEATHER, id: "Bad Id" }, () => {})).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    h.host.register(WEATHER, () => {});
    expect(() => h.host.register(WEATHER, () => {})).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    let ran = false;
    h.host.register(OTHER, () => void (ran = true), { enabled: false });
    await h.host.activateAll();
    expect(ran).toBe(false);
    expect(h.host.list().find((p) => p.manifest.id === "other")?.status).toBe("disabled");
    await expect(h.host.activate("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("the PluginContext — citizenship wired by the SDK (I13)", () => {
  async function active(h: Harness, activate: (ctx: PluginContext) => void | (() => void)): Promise<PluginContext> {
    h.host.register(WEATHER, activate);
    await h.host.activateAll();
    return h.host.contextOf("weather-gen")!;
  }

  it("ctx.log stamps the plugin id as tag and ctx", async () => {
    const h = harness();
    const ctx = await active(h, () => {});
    ctx.log.info("hello", "more");
    ctx.log.warn("careful");
    expect(h.logs.filter((l) => l.tag === "weather-gen")).toEqual([
      { level: "info", tag: "weather-gen", text: "hello", detail: "more", ctx: { pluginId: "weather-gen" } },
      { level: "warn", tag: "weather-gen", text: "careful", detail: undefined, ctx: { pluginId: "weather-gen" } },
    ]);
  });

  it("commands: a bare verb is namespaced, a foreign namespace is refused, dispatch stamps source plugin + pluginId", async () => {
    const h = harness();
    const ctx = await active(h, (c) => {
      c.commands.register({ name: "ping", title: "Ping", description: "Answers pong for the host test.", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: true }, () => "pong");
    });
    expect(h.bus.getSpec("weatherGen.ping")).toBeDefined();
    expect(ctx.commands.has("weatherGen.ping")).toBe(true);
    expect(() => ctx.commands.register({ name: "canvas.ping", title: "x", description: "y", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: false }, () => 0)).toThrowError(expect.objectContaining({ code: "BAD_COMMAND_NAME" }));
    const r = await ctx.commands.dispatch("weatherGen.ping");
    expect(r.ok).toBe(true);
    const entry = h.bus.actionLog.entries().at(-1)!;
    expect(entry).toMatchObject({ name: "weatherGen.ping", source: "plugin", pluginId: "weather-gen" });
    await flush();
    expect(h.events.find((e) => e.name === "command.dispatched")?.ctx?.pluginId).toBe("weather-gen");
  });

  it("events: listen to anything, emit only your own namespace, pluginId stamped", async () => {
    const h = harness();
    const seen: string[] = [];
    const ctx = await active(h, (c) => {
      c.events.on("canvas.*", (e) => void seen.push(e.name));
    });
    ctx.events.emit("weatherGen.fetched", { city: "Lahore" });
    expect(() => ctx.events.emit("canvas.changed", {})).toThrowError(expect.objectContaining({ code: "BAD_EVENT_NAME" }));
    expect(ctx.docs).toBeUndefined(); // docs come from the manifest, never from runtime
    expect((ctx.media as { configure?: unknown }).configure).toBeUndefined(); // the media plane, read-only
    expect(() => ctx.events.emit("weatherGen.fetched", { apiKey: "sk-live" })).toThrowError(expect.objectContaining({ code: "BAD_PAYLOAD" })); // C30
    h.hub.emit("canvas.changed", { canvasId: "c", rev: 1 });
    await flush();
    expect(h.events.find((e) => e.name === "weatherGen.fetched")).toMatchObject({ ctx: { pluginId: "weather-gen" }, payload: { city: "Lahore" } });
    expect(seen).toEqual(["canvas.changed"]);
  });

  it("runs: start → queued under the plugin id; progress starts and enriches; done/fail finish it; fail logs; cancel → cancelled", async () => {
    const h = harness();
    const ctx = await active(h, () => {});
    const r1 = ctx.runs.start("weatherGen.fetch", "Fetch Lahore", { nodeId: "n1" });
    expect(h.runs.getRun(r1.runId)).toMatchObject({ status: "queued", pluginId: "weather-gen", nodeId: "n1", nodeIds: ["n1"], canvasId: "c1", kind: "weatherGen.fetch", cancellable: true });
    r1.progress(50, "half");
    expect(h.runs.getRun(r1.runId)?.status).toBe("running"); // the first progress means started
    expect(h.runs.getRun(r1.runId)?.progress).toEqual({ pct: 50, note: "half" });
    r1.done();
    expect(h.runs.getRun(r1.runId)?.status).toBe("done");
    r1.done(); // a second finish is ignored, never throws
    const r2 = ctx.runs.start("weatherGen.fetch", "Fetch Paris");
    r2.fail(new KernelError("NETWORK", "No answer.", "Check the key."));
    expect(h.runs.getRun(r2.runId)).toMatchObject({ status: "failed", error: { code: "NETWORK", message: "No answer." } });
    expect(h.logs.at(-1)).toMatchObject({ level: "error", tag: "weather-gen", text: "No answer.", ctx: { pluginId: "weather-gen" } });
    const r3 = ctx.runs.start("weatherGen.fetch", "Fetch Rome");
    let cancelled = false;
    r3.onCancel(() => void (cancelled = true));
    expect(h.runs.cancelRun(r3.runId)).toBe(true);
    expect(cancelled).toBe(true);
    expect(r3.signal.aborted).toBe(true);
    expect(h.runs.getRun(r3.runId)?.status).toBe("cancelled"); // cancelled NOW, not when the executor notices
    expect(r3.finished).toBe(true);
    const logsBefore = h.logs.length;
    r3.fail(new Error("aborted")); // after a cancel a late failure is ignored — no error line, still cancelled
    r1.fail(new Error("late")); // after done: ignored too
    expect(h.runs.getRun(r3.runId)?.status).toBe("cancelled");
    expect(h.runs.getRun(r1.runId)?.status).toBe("done");
    expect(h.logs.length).toBe(logsBefore);
  });

  it("the node standard: runs start QUEUED; started() / the first progress start them; done() from queued is running → done in 0 ms; verb / lane / settles ride along", async () => {
    let t = 5_000;
    const h = harness({ now: () => t });
    const finished: Record<string, unknown>[] = [];
    h.hub.on("run.finished", (e) => void finished.push(e.payload as Record<string, unknown>));
    const ctx = await active(h, () => {});
    const a = ctx.runs.start("weatherGen.fetch", "a", { nodeId: "n1", verb: "Fetching", lane: "worker:weather", settles: false });
    expect(h.runs.getRun(a.runId)).toMatchObject({ status: "queued", verb: "Fetching", lane: "worker:weather", settles: false, nodeIds: ["n1"], canvasId: "c1" });
    expect(a.canvasId).toBe("c1");
    t += 10;
    a.started();
    expect(h.runs.getRun(a.runId)).toMatchObject({ status: "running", startedAt: 5_010 });
    a.started(); // idempotent
    a.setUnresponsive(true);
    expect(h.runs.activeForNode("n1")?.unresponsive).toBe(true);
    a.setUnresponsive(false);
    expect(h.runs.activeForNode("n1")?.unresponsive).toBeUndefined();
    a.done();
    a.setUnresponsive(true); // after the finish: ignored
    expect(h.runs.getRun(a.runId)?.unresponsive).toBeUndefined();

    const b = ctx.runs.start("weatherGen.fetch", "b"); // no node: no canvas captured, no BUSY bookkeeping
    expect(b.canvasId).toBeUndefined();
    expect(h.runs.getRun(b.runId)).toMatchObject({ status: "queued", nodeIds: [], settles: false });
    t += 30;
    b.done(); // never started: queued → running → done, duration 0
    expect(h.runs.getRun(b.runId)).toMatchObject({ status: "done", startedAt: 5_040, endedAt: 5_040 });
    await flush();
    expect(finished.find((f) => f.runId === b.runId)).toMatchObject({ status: "done", durationMs: 0, waitedMs: 30 });

    const c = ctx.runs.start("weatherGen.fetch", "c", { nodeId: "n2", canvasId: "c9" }); // an explicit canvas wins over the open one
    expect(c.canvasId).toBe("c9");
    expect(() => ctx.runs.start("weatherGen.fetch", "c again", { nodeId: "n2" })).toThrowError(expect.objectContaining({ code: "BUSY" }));
    c.fail(new Error("nope")); // queued → failed is legal
    expect(h.runs.getRun(c.runId)?.status).toBe("failed");
    const d = ctx.runs.start("weatherGen.fetch", "d", { nodeId: "n3" });
    h.runs.cancelRun(d.runId); // cancelled while still queued
    expect(h.runs.getRun(d.runId)?.status).toBe("cancelled");
    d.progress(10); // after the finish: ignored, never restarted
    expect(h.runs.getRun(d.runId)?.startedAt).toBeUndefined();
  });

  it("a host without an open canvas refuses a card run (BAD_PARAMS) — it would have nowhere to settle", async () => {
    const h = harness({ openCanvasId: null });
    const ctx = await active(h, () => {});
    expect(() => ctx.runs.start("weatherGen.fetch", "x", { nodeId: "n1" })).toThrowError(expect.objectContaining({ code: "BAD_PARAMS" }));
    expect(ctx.runs.start("weatherGen.fetch", "y", { nodeId: "n1", canvasId: "c2" }).canvasId).toBe("c2");
    const h2 = harness({ openCanvasId: () => null }); // injected, but no canvas is open
    const ctx2 = await active(h2, () => {});
    expect(() => ctx2.runs.start("weatherGen.fetch", "x", { nodeId: "n1" })).toThrowError(expect.objectContaining({ code: "BAD_PARAMS" }));
  });


  it("review round: a deactivate during a pending activate waits and tears down; a retained ctx is refused afterwards; the plugin's runs are cancelled", async () => {
    const h = harness();
    let release!: () => void;
    let kept!: PluginContext;
    h.host.register(WEATHER, async (c) => {
      kept = c;
      c.tabs.add({ id: "weather", title: "Weather", component: {} });
      c.runs.start("weatherGen.fetch", "long");
      await new Promise<void>((res) => (release = res));
    });
    const activation = h.host.activateAll();
    await flush();
    expect(h.host.list()[0].status).toBe("activating");
    const teardown = h.host.deactivate("weather-gen"); // arrives while activate is pending
    release();
    await activation;
    await teardown;
    expect(h.host.list()[0].status).toBe("registered");
    expect(listTabs()).toEqual([]);
    expect(h.runs.getRuns().active).toEqual([]); // the run it started was cancelled on deactivate
    expect(() => kept.tabs.add({ id: "ghost", title: "x", component: {} })).toThrowError(expect.objectContaining({ code: "NOT_AVAILABLE" }));
    expect(() => kept.events.on("canvas.*", () => {})).toThrowError(expect.objectContaining({ code: "NOT_AVAILABLE" }));
    expect(() => kept.events.emit("fetched", {})).toThrowError(expect.objectContaining({ code: "NOT_AVAILABLE" }));
    expect(() => kept.runs.start("weatherGen.x", "x")).toThrowError(expect.objectContaining({ code: "NOT_AVAILABLE" }));
    await expect(kept.commands.dispatch("nodes.describe")).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
    expect(listTabs()).toEqual([]);
    expect(h.bus.getSpec("weatherGen.ghost")).toBeUndefined();
  });

  it("review round: events.emit namespaces a bare noun like commands.register namespaces a bare verb", async () => {
    const h = harness();
    const ctx = await active(h, () => {});
    ctx.events.emit("fetched", { city: "Rome" });
    await flush();
    expect(h.events.find((e) => e.name === "weatherGen.fetched")).toMatchObject({ payload: { city: "Rome" }, ctx: { pluginId: "weather-gen" } });
  });

  it("tabs / overlays / panels / settings sections / themes register with the plugin id and vanish on deactivate; the Deactivate runs first", async () => {
    const h = harness();
    const order: string[] = [];
    h.host.register(WEATHER, (c) => {
      c.tabs.add({ id: "weather", title: "Weather", order: 5, scope: "global", icon: "Cloud", component: { tab: true } });
      c.ui.overlay("weather-modal", { modal: true });
      c.panels.add({ id: "weather-panel", slot: "canvas-right", component: {} });
      c.settingsSections.add({ id: "weather", title: "Weather", component: {} });
      c.themes.register({ id: "storm", name: "Storm", tokens: { "--accent": "#123456" } });
      c.events.on("canvas.*", () => {});
      c.commands.register({ name: "ping", title: "p", description: "pings for the deactivate test", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: false }, () => 0);
      return () => void order.push("author-deactivate");
    });
    const before = h.hub.listenerCount("canvas.*");
    await h.host.activateAll();
    expect(listTabs()).toMatchObject([{ id: "weather", pluginId: "weather-gen", icon: "Cloud", scope: "global", order: 5 }]);
    expect(listOverlays()).toMatchObject([{ id: "weather-modal", pluginId: "weather-gen" }]);
    expect(listPanels("canvas-right")).toHaveLength(1);
    expect(listSettingsSections()).toMatchObject([{ id: "weather", pluginId: "weather-gen" }]);
    expect(listThemes().map((t) => t.id)).toEqual(["storm"]);
    expect(h.hub.listenerCount("canvas.*")).toBe(before + 1);
    await h.host.deactivate("weather-gen");
    await flush();
    expect(order).toEqual(["author-deactivate"]);
    expect(listTabs()).toEqual([]);
    expect(listOverlays()).toEqual([]);
    expect(listPanels()).toEqual([]);
    expect(listSettingsSections()).toEqual([]);
    expect(listThemes()).toEqual([]);
    expect(h.hub.listenerCount("canvas.*")).toBe(before);
    expect(h.bus.getSpec("weatherGen.ping")).toBeUndefined();
    expect(h.host.list()[0].status).toBe("registered");
    expect(h.events.find((e) => e.name === "plugin.deactivated")?.ctx?.pluginId).toBe("weather-gen");
    expect(() => listTabs()).not.toThrow();
  });

  it("storageBlobs is namespaced: own prefix ok, a foreign prefix refused, a legacy prefix only for the allow-listed core plugin", async () => {
    const h = harness();
    const ctx = await active(h, () => {});
    const own = ctx.storageBlobs("weather-gen:icons:");
    await own.set("weather-gen:icons:sun", new Blob(["x"]));
    expect(await own.get("weather-gen:icons:sun")).not.toBeNull();
    await expect(own.get("promptimg:1")).rejects.toMatchObject({ code: "REJECTED" });
    expect(() => ctx.storageBlobs("promptimg:")).toThrowError(expect.objectContaining({ code: "REJECTED" }));
    h.host.register({ ...OTHER, id: "prompts", namespace: "prompts", name: "Prompts" }, () => {});
    await h.host.activateAll();
    expect(() => h.host.contextOf("prompts")!.storageBlobs("promptimg:")).not.toThrow();
  });

  it("settings: get/set/require/onChange are scoped to the plugin; ui.toast reaches the host", async () => {
    const h = harness();
    const changed: string[] = [];
    const ctx = await active(h, (c) => {
      c.settings.onChange((k) => void changed.push(k));
    });
    expect(() => ctx.settings.require("apiKey")).toThrowError(expect.objectContaining({ code: "CONFIG_MISSING", detail: expect.stringContaining("(setting: weather-gen.apiKey)") }));
    await ctx.settings.set("apiKey", "k");
    expect(ctx.settings.get("apiKey")).toBe("k");
    expect(ctx.settings.require("apiKey")).toBe("k");
    await h.settings.set("other", "x", 1); // another plugin's change is not ours
    expect(changed).toEqual(["apiKey"]);
    ctx.ui.toast("hi");
    expect(h.toasts).toEqual(["hi"]);
  });
});

describe("Phase 8 — setEnabled and unregister (K6)", () => {
  it("setEnabled(false) tears down, marks disabled, emits plugin.disabled and restores the theme; setEnabled(true) re-activates; a retained ctx stays dead", async () => {
    const h = harness();
    let activations = 0;
    h.host.register(WEATHER, (c) => {
      activations++;
      c.tabs.add({ id: "weather", title: "Weather", component: {} });
      c.commands.register({ name: "ping", title: "Ping", description: "pings for the toggle test", params: z.object({}), undo: "none", availableWhen: "always", agentVisible: false }, () => "pong");
      c.themes.register({ id: "storm", name: "Storm", tokens: { "--accent": "#123456" } });
    });
    await h.host.activateAll();
    applyTheme("storm");
    expect(activeTheme()).toBe("storm");
    const kept = h.host.contextOf("weather-gen")!;
    await h.host.setEnabled("weather-gen", false);
    await flush();
    expect(h.host.list()[0]).toMatchObject({ status: "disabled", enabled: false });
    expect(listTabs()).toEqual([]);
    expect(h.bus.getSpec("weatherGen.ping")).toBeUndefined();
    expect(listThemes()).toEqual([]);
    expect(activeTheme()).toBeNull(); // no registered "default" in this harness — the stylesheet shows
    expect(h.events.find((e) => e.name === "theme.changed")).toMatchObject({ payload: { id: "default" } });
    expect(h.events.filter((e) => e.name === "plugin.disabled")).toMatchObject([{ payload: { pluginId: "weather-gen" }, ctx: { pluginId: "weather-gen" } }]);
    expect(() => kept.tabs.add({ id: "ghost", title: "x", component: {} })).toThrowError(expect.objectContaining({ code: "NOT_AVAILABLE" }));
    await h.host.setEnabled("weather-gen", true);
    await flush();
    expect(activations).toBe(2);
    expect(h.host.list()[0]).toMatchObject({ status: "active", enabled: true });
    expect(listTabs().map((t) => t.id)).toEqual(["weather"]);
    expect(h.bus.getSpec("weatherGen.ping")).toBeDefined();
    await expect(h.host.setEnabled("nope", true)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("unregister frees the id (settings specs included) so the same id can register again — hot reload", async () => {
    const h = harness();
    h.host.register(WEATHER, (c) => void c.tabs.add({ id: "weather", title: "Weather", component: {} }));
    await h.host.activateAll();
    expect(h.settings.specs["weather-gen"]).toBeDefined();
    await h.host.unregister("weather-gen");
    expect(h.host.list()).toEqual([]);
    expect(listTabs()).toEqual([]);
    expect(h.settings.specs["weather-gen"]).toBeUndefined();
    expect(h.events.find((e) => e.name === "plugin.deactivated")?.payload).toEqual({ pluginId: "weather-gen" });
    let v2 = 0;
    h.host.register({ ...WEATHER, version: "0.2.0" }, () => void v2++);
    await h.host.activateAll();
    expect(v2).toBe(1);
    expect(h.host.list()[0].manifest.version).toBe("0.2.0");
    await expect(h.host.unregister("nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("register refuses a manifest whose declared command is outside its namespace (parsePluginManifest is in force)", () => {
    const h = harness();
    expect(() => h.host.register({ ...OTHER, contributes: { commands: ["weather.fetch"] } }, () => {})).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST", detail: expect.stringContaining("other.") }));
  });
});

describe("node types from plugins — executors run inside kernel runs (J13)", () => {
  const WEATHER_NODE = {
    id: "weatherGen",
    name: "Weather card",
    category: "generators",
    ports: [
      { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" },
      { id: "sky", dataType: "image", direction: "in", capacity: 1, label: "Sky" },
      { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Card" },
    ],
    defaults: { city: "Lahore" },
    agent: { description: "Draws a weather card for a city." },
    ui: { component: "WeatherNode", minimapColor: "#123456" },
  } as const;

  it("register → manifest + components + executor; executeNode → done; a throw → failed with the KernelError; cancel → cancelled; deactivate removes all three", async () => {
    const h = harness();
    let handle: RunHandle | undefined;
    let mode: "ok" | "throw" | "wait" = "ok";
    h.host.register(WEATHER, (c) => {
      c.nodeTypes.register(WEATHER_NODE as never, { WeatherNode: { comp: true } }, async ({ run, ctx }) => {
        handle = run;
        if (mode === "throw") ctx.settings.require("apiKey");
        if (mode === "wait") await new Promise<void>((res) => run.onCancel(res));
        run.progress(100);
      });
    });
    await h.host.activateAll();
    expect(getNodeType("weatherGen")?.name).toBe("Weather card");
    expect(h.components.get("WeatherNode")).toEqual({ comp: true });
    expect(executorFor("weatherGen")?.pluginId).toBe("weather-gen");

    await h.host.executeNode({ id: "w1", type: "weatherGen", data: {} });
    expect(h.runs.getRun(handle!.runId)).toMatchObject({ status: "done", pluginId: "weather-gen", nodeId: "w1", canvasId: "c1", kind: "weatherGen.execute", progress: { pct: 100 } });
    expect(handle!.canvasId).toBe("c1"); // captured at start from the open canvas

    mode = "throw";
    await h.host.executeNode({ id: "w2", type: "weatherGen", data: {} });
    expect(h.runs.getRun(handle!.runId)).toMatchObject({ status: "failed", error: { code: "CONFIG_MISSING" } });
    expect(h.logs.at(-1)).toMatchObject({ level: "error", tag: "weather-gen", ctx: { pluginId: "weather-gen" } });

    mode = "wait";
    const p = h.host.executeNode({ id: "w3", type: "weatherGen", data: {} });
    const activeRun = h.runs.getRuns().active.find((r) => r.nodeId === "w3")!;
    // the node standard: a second run on the SAME card is refused while the first is live
    await expect(h.host.executeNode({ id: "w3", type: "weatherGen", data: {} })).rejects.toMatchObject({ code: "BUSY" });
    expect(h.runs.cancelRun(activeRun.runId)).toBe(true);
    await p;
    expect(h.runs.getRun(activeRun.runId)?.status).toBe("cancelled");

    await expect(h.host.executeNode({ id: "x", type: "imageGen", data: {} })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await h.host.deactivate("weather-gen");
    expect(getNodeType("weatherGen")).toBeUndefined();
    expect(h.components.has("WeatherNode")).toBe(false);
    expect(executorFor("weatherGen")).toBeUndefined();
  });
});

describe("executeNode settles the card through the one terminal writer (C6)", () => {
  const TOOL: PluginManifest = { id: "tool-gen", name: "Tool", version: "1.0.0", apiVersion: 1, namespace: "toolGen", contributes: {} };
  const TOOL_NODE = {
    id: "toolGen",
    name: "Tool card",
    category: "generators",
    ports: [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Out" }],
    defaults: {},
    agent: { description: "A card that runs." },
    ui: { component: "ToolNode" },
  } as const;

  it("done carries the executor's note / resultNodeId / patch; a throw settles failed (message + code); a cancel settles cancelled; rethrow rethrows; the canvas is the one captured at start", async () => {
    const { configureNodeOutcomeSink } = await import("../src/kernel/runs/nodeOutcome");
    const h = harness();
    const writes: { where: string; canvasId?: string; nodeId: string; set: Record<string, unknown>; del: string[]; liveAtWrite: boolean }[] = [];
    configureNodeOutcomeSink({
      openCanvasId: () => "c1",
      applyOpen: (items) => {
        for (const it of items) writes.push({ where: "open", nodeId: it.nodeId, set: it.set, del: it.del, liveAtWrite: !!h.runs.activeForNode(it.nodeId) });
        return [];
      },
      applyClosed: async (canvasId, items) => {
        for (const it of items) writes.push({ where: "closed", canvasId, nodeId: it.nodeId, set: it.set, del: it.del, liveAtWrite: !!h.runs.activeForNode(it.nodeId) });
        return { where: "closed", missing: [] };
      },
    });
    let mode: "ok" | "throw" | "wait" = "ok";
    h.host.register(TOOL, (c) => {
      c.nodeTypes.register(TOOL_NODE as never, { ToolNode: {} }, async ({ run, ctx }) => {
        if (mode === "throw") ctx.settings.require("apiKey");
        if (mode === "wait") await new Promise<void>((res) => run.onCancel(res));
        return { note: "3 frames", resultNodeId: "res1", patch: { frames: 3, stale: undefined }, value: { frames: 3 } };
      });
    });
    await h.host.activateAll();
    try {
      // done: the value comes back, the card's outcome is written BEFORE the run leaves the registry
      expect(await h.host.executeNode({ id: "k1", type: "toolGen", data: {} })).toMatchObject({ value: { frames: 3 } });
      expect(writes.at(-1)).toMatchObject({ where: "open", nodeId: "k1", set: { frames: 3, lastRun: { status: "done", kind: "toolGen.execute", note: "3 frames", resultNodeId: "res1", wrote: ["frames", "stale"] } }, del: ["stale"], liveAtWrite: true });
      const runId = (writes.at(-1)!.set.lastRun as { runId: string }).runId;
      expect(h.runs.getRun(runId)?.status).toBe("done");

      // a caller-captured canvas that is not open → the closed-canvas write
      await h.host.executeNode({ id: "k2", type: "toolGen", data: {} }, { canvasId: "c2" });
      expect(writes.at(-1)).toMatchObject({ where: "closed", canvasId: "c2", nodeId: "k2", set: { lastRun: { status: "done" } } });

      // a throw: failed with the KernelError's message and code; swallowed by default, rethrown on request
      mode = "throw";
      expect(await h.host.executeNode({ id: "k3", type: "toolGen", data: {} })).toBeUndefined();
      expect(writes.at(-1)!.set.lastRun).toMatchObject({ status: "failed", code: "CONFIG_MISSING" });
      expect(typeof (writes.at(-1)!.set.lastRun as { error: string }).error).toBe("string");
      await expect(h.host.executeNode({ id: "k4", type: "toolGen", data: {} }, { rethrow: true })).rejects.toMatchObject({ code: "CONFIG_MISSING" });
      expect(writes.at(-1)).toMatchObject({ nodeId: "k4", set: { lastRun: { status: "failed" } } });

      // a cancel: the card reads cancelled (no error), whatever the executor returned after it
      mode = "wait";
      const p = h.host.executeNode({ id: "k5", type: "toolGen", data: {} }, { rethrow: true });
      const live = h.runs.getRuns().active.find((r) => r.nodeId === "k5")!;
      h.runs.cancelRun(live.runId);
      await expect(p).rejects.toMatchObject({ code: "CANCELLED" });
      expect(writes.at(-1)).toMatchObject({ nodeId: "k5", set: { lastRun: { status: "cancelled", runId: live.runId } } });
      expect((writes.at(-1)!.set.lastRun as { error?: string }).error).toBeUndefined();
      expect(writes.at(-1)!.set).not.toHaveProperty("frames"); // a cancelled run writes no result
    } finally {
      configureNodeOutcomeSink(null);
    }
  });
});

describe("the core plugins (P7.5) on a fresh host", () => {
  it("processes registers its tab through the host; a disabled core plugin registers but never activates", async () => {
    const { registerCorePlugins, CORE_PLUGINS } = await import("../src/plugins/registerCore");
    const h = harness();
    registerCorePlugins(h.host, CORE_PLUGINS, new Set());
    await h.host.activateAll();
    expect(h.host.list().map((p) => [p.manifest.id, p.status])).toEqual(CORE_PLUGINS.map((p) => [p.manifest.id, "active"]));
    expect(listTabs().map((t) => t.id)).toContain("processes");
    expect(h.hub.listenerCount("run.*")).toBeGreaterThanOrEqual(1);
    await h.host.deactivate("processes");
    expect(listTabs().map((t) => t.id)).not.toContain("processes");

    const h2 = harness();
    resetUi();
    resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
    registerCorePlugins(h2.host, CORE_PLUGINS, new Set(["processes"]));
    await h2.host.activateAll();
    expect(h2.host.list().find((p) => p.manifest.id === "processes")?.status).toBe("disabled");
    expect(listTabs().map((t) => t.id)).not.toContain("processes");
  }, 20000); // the dynamic import pulls all five core plugins (docs-hub bundles the handbook) — slow under full-suite parallel load
});

describe("ctx.surfaces — the key router's plugin SDK (L7a)", () => {
  const KEYS: PluginManifest = { id: "keys-demo", namespace: "keysDemo", name: "Keys", version: "1.0.0", apiVersion: 1, contributes: {} };
  const row = (id: string): Binding => ({ id, label: id, match: { combo: "Q" }, repeat: "ignore", run: () => null });

  it("a tab gets its key root (tab:<id>, extending app) and loses it with the plugin", async () => {
    const h = harness();
    h.host.register(KEYS, (ctx) => ctx.tabs.add({ id: "keys-demo", title: "Keys", component: null }));
    await h.host.activate("keys-demo");
    expect(getSurface(tabSurfaceId("keys-demo"))).toMatchObject({ pluginId: "keys-demo", bindings: [] });
    expect(chainOf(tabSurfaceId("keys-demo"), "keys-demo").map((x) => x.id)).toEqual(["tab:keys-demo"]); // app is not registered in this test
    await h.host.deactivate("keys-demo");
    expect(getSurface(tabSurfaceId("keys-demo"))).toBeUndefined();
  });

  it("surfaces, bindings and modals are namespaced; a foreign id is refused", async () => {
    const h = harness();
    const errors: string[] = [];
    h.host.register(KEYS, (ctx) => {
      const tryIt = (fn: () => unknown) => {
        try {
          fn();
        } catch (e) {
          errors.push((e as Error).message);
        }
      };
      tryIt(() => ctx.surfaces.register({ id: "studio.strip", label: "x", bindings: [] }));
      tryIt(() => ctx.surfaces.register({ id: "keysDemo.pane", label: "x", bindings: [row("canvas.steal")] }));
      tryIt(() => ctx.surfaces.addBindings("tab:canvas", [row("canvas.steal")]));
      tryIt(() => ctx.surfaces.pushModal({ id: "studio.modal", block: true, bindings: [] }));
      tryIt(() => ctx.surfaces.activate("canvas"));
      ctx.surfaces.register({ id: "keysDemo.pane", label: "Pane", bindings: [row("keysDemo.q")] });
      ctx.surfaces.addBindings("tab:canvas", [row("keysDemo.r")]);
    });
    registerSurface({ id: "tab:canvas", label: "Canvas tab", bindings: [] });
    await h.host.activate("keys-demo");
    expect(errors).toHaveLength(5);
    expect(errors.every((m) => m.includes('"keysDemo."'))).toBe(true);
    expect(getSurface("keysDemo.pane")?.pluginId).toBe("keys-demo");
    expect(getSurface("tab:canvas")?.bindings.map((x) => x.id)).toEqual(["keysDemo.r"]);
    await h.host.deactivate("keys-demo");
    expect(getSurface("keysDemo.pane")).toBeUndefined();
    expect(getSurface("tab:canvas")?.bindings).toEqual([]); // the core surface stays, the plugin's rows leave
  });

  it("a bare modal id is namespaced; its close pops it; an open modal leaves with the plugin; activate reaches the app's router", async () => {
    const h = harness();
    let ctxRef: import("../src/kernel/plugins/context").PluginContext | null = null;
    h.host.register(KEYS, (ctx) => void (ctxRef = ctx));
    await h.host.activate("keys-demo");
    const ctx = ctxRef!;
    const close = ctx.surfaces.pushModal({ id: "picker", block: true, bindings: [row("keysDemo.close")] });
    expect(topModal()?.id).toBe("keysDemo.picker");
    close();
    expect(topModal()).toBeNull();
    ctx.surfaces.pushModal({ id: "picker", block: true, bindings: [] });
    ctx.surfaces.activate("keysDemo.pane");
    expect(h.activated).toEqual(["keysDemo.pane"]);
    await h.host.deactivate("keys-demo");
    expect(topModal()).toBeNull();
    expect(() => ctx.surfaces.register({ id: "keysDemo.late", label: "x", bindings: [] })).toThrow(/not active/);
  });
});
