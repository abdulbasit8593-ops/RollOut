/**
 * FP1-4 — the left dock: the sidebarPanels registry (order/title sort, ids,
 * disposers), the two sidebar.* commands on the real core registry (the
 * derived libOpen.canvas, NOT_FOUND naming the panels, toggle semantics,
 * the last-open restore), the keymap entry, and the source contract: the
 * old LeftRail is gone, the canvas host's right rail has no Library button,
 * the shell mounts the dock from the registry, hostWiring registers the
 * core panels before the plugins.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { getSidebarPanel, listSidebarPanels, registerSidebarPanel, subscribeUi } from "../src/kernel/registry/ui";
import { SIDEBAR_MIN_W, clampSidebarW, parseSidebarChoice, useApp } from "../src/state/appStore";
import { KEY_ACTIONS } from "../src/shortcuts/keymap";
import { KNOWN_ICONS, resolveIcon } from "../src/sidebar/icons";
import "../src/sidebar/register"; // the two core panels (Navigator, Lines), as hostWiring does
// FP1-6: the Library panel is the Library PLUGIN's contribution — stand in for its activation here (tests/library.plugin.test.ts drives the real one)
registerSidebarPanel({ id: "library", title: "Library", icon: "LibraryBig", order: 20, component: null, pluginId: "library" });

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const bus = createCommandBus();
registerCoreCommands(bus);
bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });

const fail = async (name: string, params: unknown) => {
  const r = await bus.dispatch(name, params);
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
};

beforeEach(() => useApp.getState().setSidebarPanel("navigator"));

describe("the sidebarPanels registry", () => {
  it("the core panels register at import in strip order; a plugin's panel sorts by order then title; bad and duplicate ids are refused; the disposer removes only its own entry", () => {
    expect(listSidebarPanels().map((p) => p.id)).toEqual(["navigator", "lines", "library"]);
    expect(listSidebarPanels().map((p) => p.pluginId)).toEqual(["core", "core", "library"]);
    let fires = 0;
    const off = subscribeUi(() => fires++);
    const offB = registerSidebarPanel({ id: "weather-b", title: "Beta", order: 15, component: null, pluginId: "weather" });
    const offA = registerSidebarPanel({ id: "weather-a", title: "Alpha", order: 15, component: null, pluginId: "weather" });
    expect(listSidebarPanels().map((p) => p.id)).toEqual(["navigator", "lines", "weather-a", "weather-b", "library"]);
    expect(fires).toBe(2);
    expect(() => registerSidebarPanel({ id: "Bad Id", title: "x", component: null, pluginId: "x" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(() => registerSidebarPanel({ id: "navigator", title: "x", component: null, pluginId: "x" })).toThrowError(expect.objectContaining({ code: "BAD_MANIFEST" }));
    expect(getSidebarPanel("weather-a")?.order).toBe(15);
    offA();
    offB();
    off();
    expect(listSidebarPanels().map((p) => p.id)).toEqual(["navigator", "lines", "library"]);
    expect(getSidebarPanel("weather-a")).toBeUndefined();
  });

  it("the host resolves icon names from a curated map and never crashes on an unknown one", () => {
    expect(KNOWN_ICONS).toContain("Layers");
    expect(resolveIcon("Layers")).not.toBe(resolveIcon("nope"));
    expect(resolveIcon(undefined)).toBe(resolveIcon("nope")); // the box
  });
});

describe("sidebar.setPanel / sidebar.toggle", () => {
  it("setPanel opens a registered panel and derives libOpen.canvas; an unknown id is NOT_FOUND naming the registered ones", async () => {
    expect(await bus.dispatch("sidebar.setPanel", { id: "library" })).toMatchObject({ ok: true, value: { panel: "library" } });
    expect(useApp.getState().sidebarPanel).toBe("library");
    expect(useApp.getState().libOpen.canvas).toBe(true); // the Inspector's yield rule and the Library shortcuts read this
    expect(await bus.dispatch("sidebar.setPanel", { id: "lines" })).toMatchObject({ ok: true, value: { panel: "lines" } });
    expect(useApp.getState().libOpen.canvas).toBe(false);
    const e = await fail("sidebar.setPanel", { id: "ghost" });
    expect(e.code).toBe("NOT_FOUND");
    expect(e.detail).toContain("navigator, lines, library");
  });

  it("toggle without an id collapses, then restores the last open panel; with an id it opens or collapses that panel", async () => {
    await bus.dispatch("sidebar.setPanel", { id: "lines" });
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: null } });
    expect(useApp.getState().sidebarPanel).toBeNull();
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: "lines" } }); // the last one, not the first
    expect(await bus.dispatch("sidebar.toggle", { id: "library" })).toMatchObject({ ok: true, value: { panel: "library" } });
    expect(useApp.getState().libOpen.canvas).toBe(true);
    expect(await bus.dispatch("sidebar.toggle", { id: "library" })).toMatchObject({ ok: true, value: { panel: null } });
    expect(useApp.getState().libOpen.canvas).toBe(false);
    expect((await fail("sidebar.toggle", { id: "ghost" })).code).toBe("NOT_FOUND");
  });

  it("the legacy setLibOpen('canvas') door drives the dock: open = the Library panel, close = collapse only when the Library was showing", () => {
    const app = useApp.getState();
    app.setLibOpen("canvas", true);
    expect(useApp.getState().sidebarPanel).toBe("library");
    app.setLibOpen("canvas", false);
    expect(useApp.getState().sidebarPanel).toBeNull();
    app.setSidebarPanel("navigator");
    app.setLibOpen("canvas", false); // the Library was not showing — the Navigator stays
    expect(useApp.getState().sidebarPanel).toBe("navigator");
    expect(useApp.getState().libOpen.canvas).toBe(false);
    app.setLibOpen("docs", false); // the Documents host keeps its own flag
    expect(useApp.getState().libOpen.docs).toBe(false);
    expect(useApp.getState().sidebarPanel).toBe("navigator");
  });

  it("Ctrl+B is the rebindable sidebar.toggle key and the shortcuts hook dispatches it on the canvas; `/` is the rebindable Navigator search key (F12)", () => {
    expect(KEY_ACTIONS.find((a) => a.id === "sidebar.toggle")?.def).toBe("Ctrl+B");
    expect(KEY_ACTIONS.find((a) => a.id === "nav.focusSearch")?.def).toBe("/");
    expect(SOURCES["/src/shortcuts/coreSurfaces.ts"]).toContain('match: { action: "sidebar.toggle" }'); // a tab:canvas binding of the key router
  });

  it("a remembered panel that is no longer registered counts as collapsed: toggle opens the FIRST registered panel at once (review R5)", async () => {
    useApp.getState().setSidebarPanel("weather-gone"); // remembered, never registered — the dock shows nothing
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: "navigator" } }); // not "collapse an invisible panel"
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: null } });
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: "navigator" } });
    useApp.getState().setSidebarPanel("weather-gone");
    expect(await bus.dispatch("sidebar.toggle", { id: "lines" })).toMatchObject({ ok: true, value: { panel: "lines" } });
  });

  it("a plugin's panel arrives through ctx.sidebarPanels.add, is declared in contributes.sidebarPanels, and leaves with the plugin", async () => {
    const { createPluginHost } = await import("../src/kernel/plugins/host");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const { createRunRegistry } = await import("../src/kernel/runs/runRegistry");
    const { createMediaService } = await import("../src/kernel/media/mediaService");
    const { createSettingsService } = await import("../src/kernel/services/settings");
    const { PluginManifestSchema } = await import("../src/kernel/protocol/manifests");
    const manifest = {
      id: "weather",
      namespace: "weather",
      name: "Weather",
      version: "1.0.0",
      apiVersion: 1,
      contributes: { sidebarPanels: [{ id: "weather", title: "Weather", icon: "Layers", order: 30 }] },
    };
    expect(PluginManifestSchema.safeParse(manifest).success).toBe(true);
    expect(PluginManifestSchema.safeParse({ ...manifest, contributes: { sidebarPanels: [{ id: "Bad Id", title: "x" }] } }).success).toBe(false);
    const hub = createEventHub();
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
    });
    host.register(PluginManifestSchema.parse(manifest), (ctx) => {
      ctx.sidebarPanels.add({ id: "weather", title: "Weather", icon: "Layers", order: 30, component: () => null });
    });
    await host.activateAll();
    expect(listSidebarPanels().map((p) => p.id)).toEqual(["navigator", "lines", "library", "weather"]);
    expect(getSidebarPanel("weather")?.pluginId).toBe("weather");
    expect(await bus.dispatch("sidebar.setPanel", { id: "weather" })).toMatchObject({ ok: true, value: { panel: "weather" } });
    await host.setEnabled("weather", false);
    expect(listSidebarPanels().map((p) => p.id)).toEqual(["navigator", "lines", "library"]); // gone with the plugin
    expect(await bus.dispatch("sidebar.toggle", {})).toMatchObject({ ok: true, value: { panel: "navigator" } }); // the open one vanished → toggle opens the first
  });

  it("the width clamps to the minimum (and to 60 % of the window when there is one); the persisted choice parses absent = default, empty = collapsed", () => {
    useApp.getState().setSidebarW(10);
    expect(useApp.getState().sidebarW).toBe(SIDEBAR_MIN_W);
    useApp.getState().setSidebarW(333.4);
    expect(useApp.getState().sidebarW).toBe(333);
    expect(clampSidebarW(100)).toBe(SIDEBAR_MIN_W);
    expect(parseSidebarChoice(null)).toBe("navigator");
    expect(parseSidebarChoice("")).toBeNull();
    expect(parseSidebarChoice("library")).toBe("library");
  });
});

describe("the shell in the source", () => {
  it("LeftRail is gone; the canvas host's right rail has no Library button; the shell mounts <LeftDock /> and nothing else on the left; hostWiring registers the core panels before the plugins", () => {
    expect(Object.keys(SOURCES)).not.toContain("/src/canvas/LeftRail.tsx");
    const rail = SOURCES["/src/canvas/ToolsRail.tsx"];
    expect(rail).toMatch(/host === "docs" && \(\s*<button[^]*?<LibraryBig/); // the Library button is docs-only now
    expect(rail).not.toContain("CanvasLibPanel");
    const shell = SOURCES["/src/BrollCanvasApp.tsx"];
    expect(shell).toContain("<LeftDock />");
    for (const gone of ["LeftRail", "LinesNav", "CanvasLibPanel", "linesOpen"]) expect(shell, gone).not.toContain(gone);
    expect(SOURCES["/src/plugins/hostWiring.ts"]).toContain('import "../sidebar/register"');
    expect(SOURCES["/src/sidebar/LeftDock.tsx"]).toContain('run("sidebar.toggle"'); // every click a command (I18)
    expect(SOURCES["/src/sidebar/LeftDock.tsx"]).toContain("listSidebarPanels"); // never a literal panel list
    expect(SOURCES["/src/shortcuts/coreSurfaces.ts"]).toContain("useApp.getState().libOpen.canvas"); // the canvas surface's Escape reads the derived flag (FP1-6 dropped the Inspector's editor clause)
  });
});
