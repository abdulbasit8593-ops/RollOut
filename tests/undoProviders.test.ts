/**
 * FP2-4 — undo providers + plugin key actions: history.undo / redo reach the
 * provider of the FOCUSED view (the canvas registers itself in the bus hooks;
 * a second provider owns another view), the keymap and the agent tool route
 * through them, and a plugin's ctx.keys.register lands in the rebindable key
 * table — namespaced, and gone with the plugin.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { configureHistoryFocus, focusedHistory, listHistoryProviders, registerHistoryProvider } from "../src/kernel/registry/history";
import { listRegisteredKeyActions, registerKeyActions, resetKeyActions } from "../src/kernel/registry/keyActions";
import { keyOf, listKeyActions, matchesKey } from "../src/shortcuts/keymap";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import type { PluginManifest } from "../src/kernel/protocol/manifests";

const SOURCES = import.meta.glob("/src/{shortcuts/keymap.ts,agent/tools.ts,shortcuts/useShortcuts.ts}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

afterEach(() => resetKeyActions());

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

  it("the keymap's Ctrl+Z / Ctrl+Shift+Z, the agent's undo tool and the off-canvas router all go through history.*", () => {
    expect(SOURCES["/src/shortcuts/keymap.ts"]).toContain('key("history.undo")');
    expect(SOURCES["/src/shortcuts/keymap.ts"]).toContain('key("history.redo")');
    expect(SOURCES["/src/shortcuts/keymap.ts"]).not.toContain('key("canvas.undo")');
    expect(SOURCES["/src/agent/tools.ts"]).toContain('deps.dispatch("history.undo"');
    expect(SOURCES["/src/shortcuts/useShortcuts.ts"]).toContain('"history.redo" : "history.undo"');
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
