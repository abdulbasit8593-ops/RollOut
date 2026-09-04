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
import { useApp } from "../src/state/appStore";
import { KEY_ACTIONS } from "../src/shortcuts/keymap";
import { KNOWN_ICONS, resolveIcon } from "../src/sidebar/icons";
import "../src/sidebar/register"; // the three core panels, as hostWiring does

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
    expect(listSidebarPanels().map((p) => p.pluginId)).toEqual(["core", "core", "core"]);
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

  it("Ctrl+B is the rebindable sidebar.toggle key and the shortcuts hook dispatches it on the canvas", () => {
    expect(KEY_ACTIONS.find((a) => a.id === "sidebar.toggle")?.def).toBe("Ctrl+B");
    expect(SOURCES["/src/shortcuts/useShortcuts.ts"]).toContain('matchesKey(e, "sidebar.toggle")');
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
    expect(SOURCES["/src/inspector/InspectorPanel.tsx"]).toContain("s.libOpen.canvas"); // the yield rule reads the derived flag
  });
});
