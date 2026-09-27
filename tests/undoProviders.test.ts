/**
 * FP2-4 — undo providers + plugin key actions: history.undo / redo reach the
 * provider of the ACTIVE key surface (its declared chain names a history), else
 * the provider of the FOCUSED view (the canvas registers itself in the bus
 * hooks; a second provider owns another view); the key router's undo rows and
 * the agent tool route through them, and a plugin's ctx.keys.register lands in
 * the rebindable key table — namespaced, and gone with the plugin.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { configureHistoryFocus, focusedHistory, listHistoryProviders, registerHistoryProvider } from "../src/kernel/registry/history";
import { registerSurface, resetSurfaces } from "../src/kernel/registry/surfaces";
import { coreSurfaceSpecs } from "../src/shortcuts/coreSurfaces";
import { listRegisteredKeyActions, registerKeyActions, resetKeyActions } from "../src/kernel/registry/keyActions";
import { keyOf, listKeyActions, matchesKey } from "../src/shortcuts/keymap";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import type { PluginManifest } from "../src/kernel/protocol/manifests";

const SOURCES = import.meta.glob("/src/{shortcuts/keymap.ts,agent/tools.ts,shortcuts/coreSurfaces.ts,commands/hooks.ts,plugins/studio/timeline/TimelineEditor.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

afterEach(() => {
  resetKeyActions();
  resetSurfaces();
});

describe("history.undo / history.redo", () => {
  it("ask the provider of the focused view; the canvas is registered by the bus hooks; another view's provider answers on its tab", async () => {
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    expect(listHistoryProviders().map((p) => p.id)).toContain("canvas");
    let view = "canvas";
    configureHistoryFocus(() => view);
    expect(focusedHistory()?.id).toBe("canvas");
    const past: number[] = [1];
    const future: number[] = [];
    const off = registerHistoryProvider({
      id: "studio",
      views: ["studio"],
      canUndo: () => past.length > 0,
      canRedo: () => future.length > 0,
      undo: () => (past.length ? (future.push(past.pop()!), true) : false),
      redo: () => (future.length ? (past.push(future.pop()!), true) : false),
    });
    view = "studio";
    expect((await bus.dispatch("history.undo", {})).ok && true).toBe(true);
    let r = await bus.dispatch("history.undo", {});
    expect(r.ok && r.value).toEqual({ applied: false, provider: "studio" }); // the one step was undone by the first call
    r = await bus.dispatch("history.redo", {});
    expect(r.ok && r.value).toEqual({ applied: true, provider: "studio" });
    view = "docs";
    r = await bus.dispatch("history.undo", {});
    expect(r.ok && r.value).toEqual({ applied: false, provider: null }); // Documents keeps no history
    off();
    view = "studio";
    r = await bus.dispatch("history.undo", {});
    expect(r.ok && r.value).toEqual({ applied: false, provider: null });
  });

  it("the key router's Ctrl+Z / Ctrl+Shift+Z (the app surface, every tab) and the agent's undo tool all go through history.*", () => {
    const core = SOURCES["/src/shortcuts/coreSurfaces.ts"];
    expect(core).toContain('command: "history.undo", params: { surface: at.owner }');
    expect(core).toContain('command: "history.redo", params: { surface: at.owner }');
    expect(core).not.toContain("canvas.undo");
    expect(SOURCES["/src/shortcuts/keymap.ts"]).toMatch(/id: "app\.undo"[^\n]*surface: "app"/);
    expect(SOURCES["/src/agent/tools.ts"]).toContain('deps.dispatch("history.undo"');
    expect(SOURCES["/src/commands/hooks.ts"]).toContain("configureHistoryFocus({ view: () => useApp.getState().view, surface: activeSurface })");
  });

  it("the timeline toolbar's Undo / Redo name their own surface (the strip's undo the strip, whatever was clicked last)", () => {
    const ed = SOURCES["/src/plugins/studio/timeline/TimelineEditor.tsx"];
    expect(ed).toContain('run("history.undo", { surface: keySurface })');
    expect(ed).toContain('run("history.redo", { surface: keySurface })');
    expect(ed).toContain('const keySurface = variant === "canvas" ? STRIP_SURFACE : TIMELINE_SURFACE;');
    expect(ed).not.toMatch(/run\("history\.(undo|redo)"\)/);
  });

  it("undo follows the active SURFACE: its chain names the provider; a named provider that is absent answers null, never another's; no surface = the view's", async () => {
    const bus = createCommandBus();
    registerCoreCommands(bus);
    bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
    for (const spec of coreSurfaceSpecs()) registerSurface(spec);
    registerSurface({ id: "studio.strip", label: "strip", history: "studio", bindings: [] });
    registerSurface({ id: "terminal.drawer", label: "drawer", bindings: [] });
    let active: string | null = "canvas";
    configureHistoryFocus({ view: () => "canvas", surface: () => active });
    expect(focusedHistory()?.id).toBe("canvas"); // canvas → tab:canvas (history canvas)
    expect(focusedHistory("inspector")?.id).toBe("canvas"); // inspector extends canvas
    expect(focusedHistory("terminal.drawer")?.id).toBe("canvas"); // no history on its chain → the view's
    expect(focusedHistory("studio.strip")).toBeNull(); // names "studio", which is not registered → null, NOT the canvas
    const past: number[] = [1];
    const off = registerHistoryProvider({ id: "studio", views: ["studio"], canUndo: () => past.length > 0, canRedo: () => false, undo: () => past.pop() !== undefined, redo: () => false });
    expect(focusedHistory("studio.strip")?.id).toBe("studio"); // on the CANVAS tab
    let r = await bus.dispatch("history.undo", { surface: "studio.strip" });
    expect(r.ok && r.value).toEqual({ applied: true, provider: "studio" });
    active = "studio.strip";
    r = await bus.dispatch("history.undo", {}); // an agent's bare undo follows the active surface
    expect(r.ok && r.value).toEqual({ applied: false, provider: "studio" });
    active = null;
    r = await bus.dispatch("history.redo", {});
    expect(r.ok && r.value).toMatchObject({ provider: "canvas" }); // nothing active: the tab's provider (the old rule)
    off();
  });

  it("a recipe's history.undo {} (broll-kernel v4) still validates: the new surface param is optional", () => {
    const bus = createCommandBus();
    registerCoreCommands(bus);
    const spec = bus.getSpec("history.undo")!;
    expect(spec.params.safeParse({}).success).toBe(true);
    expect(spec.params.safeParse({ surface: "studio.strip" }).success).toBe(true);
    expect(spec.params.safeParse({ surface: 3 }).success).toBe(false);
  });
});

describe("ctx.keys.register", () => {
  it("adds namespaced rebindable actions that keyOf / matchesKey / listKeyActions see, refuses a foreign namespace, and removes them on deactivate", async () => {
    const bus = createCommandBus();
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
    const manifest: PluginManifest = { id: "cutter", namespace: "cutter", name: "Cutter", version: "1.0.0", apiVersion: 1, contributes: {} };
    let foreign: unknown = null;
    host.register(
      manifest,
      (ctx) => {
        ctx.keys.register([{ id: "cutter.split", label: "Cutter · split", def: "Ctrl+B" }]);
        try {
          ctx.keys.register([{ id: "other.thing", label: "x", def: "X" }]);
        } catch (e) {
          foreign = e;
        }
      },
      { trust: "core", origin: "bundled" },
    );
    await host.activateAll();
    expect(foreign).toMatchObject({ code: "BAD_MANIFEST" });
    expect(listRegisteredKeyActions().map((a) => a.id)).toEqual(["cutter.split"]);
    expect(listKeyActions().some((a) => a.id === "cutter.split")).toBe(true);
    expect(keyOf("cutter.split")).toBe("Ctrl+B");
    expect(matchesKey({ key: "b", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }, "cutter.split")).toBe(true);
    expect(matchesKey({ key: "b", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, "cutter.split")).toBe(false);
    await host.setEnabled("cutter", false);
    expect(listRegisteredKeyActions()).toEqual([]);
    expect(keyOf("cutter.split")).toBe("");
  });

  it("the registry itself refuses an un-namespaced id", () => {
    expect(() => registerKeyActions([{ id: "split", label: "x", def: "B" }])).toThrow(/namespaced/);
  });
});
