/**
 * Phase 7, P7.5.3 — the Settings plugin: sections come from the kernel
 * service (slices register their own), the factory reset is a command behind a
 * confirm word that leaves secrets alone, secrets have their own word,
 * plugin-owned databases join the reset list, and settings.listPlugins shows a
 * failed plugin with its error.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { commandBus, createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry, runRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createPluginHost } from "../src/kernel/plugins/host";
import { KernelError } from "../src/kernel/protocol/errors";
import { listSettingsSections, registerSettingsSection, resetSettingsSections } from "../src/kernel/registry/settingsSections";
import { listOverlays, resetUi } from "../src/kernel/registry/ui";
import { resetSurfaces } from "../src/kernel/registry/surfaces";
import { settingsService } from "../src/kernel/services/settings";
import { allDatabases, registerAppDatabase, registeredDbClosers } from "../src/kernel/services/databases";
import { createIdbFallbackSecretStore, createIdbSettingsPersistence } from "../src/kernel/services/settingsIdb";
import { registerCoreCommands } from "../src/commands/registerCore";
import { registerCorePlugins } from "../src/plugins/registerCore";
import * as settings from "../src/plugins/settings";

function boot() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ projectOpen: true, canvasOpen: true }) });
  const hub = createEventHub();
  const host = createPluginHost({
    bus,
    hub,
    runs: createRunRegistry({ hub }),
    media: createMediaService(),
    settings: settingsService,
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  return { bus, host };
}

beforeEach(() => {
  resetUi();
  resetSurfaces(); // the host registers each plugin tab's key root (tab:<id>)
  resetSettingsSections();
});

describe("the Settings plugin", () => {
  it("the slices register their sections through the kernel service; the plugin adds its own; the tab renders them in order", async () => {
    // the three slice modules register at module evaluation (imported by hostWiring in the app); here the same calls
    registerSettingsSection({ id: "docs-extras-left", title: "Left extra words", order: 10, component: null });
    registerSettingsSection({ id: "docs-extras-right", title: "Right extra words", order: 20, component: null });
    registerSettingsSection({ id: "shortcuts", title: "Shortcuts", order: 30, component: null });
    registerSettingsSection({ id: "library-hygiene", title: "Library hygiene", order: 40, component: null });
    const { host } = boot();
    registerCorePlugins(host, [settings], new Set());
    await host.activateAll();
    expect(host.list()[0]).toMatchObject({ manifest: { id: "settings" }, status: "active" });
    expect(listSettingsSections().map((s) => [s.id, s.order, s.pluginId])).toEqual([
      ["docs-extras-left", 10, "core"],
      ["docs-extras-right", 20, "core"],
      ["shortcuts", 30, "core"],
      ["library-hygiene", 40, "core"],
      // FP1-1: the FlowPilot section (order 45) moved to the google-flow-nodes plugin — not activated in this suite
      ["plugins", 50, "settings"],
      ["agent", 55, "settings"], // Phase 10: the MCP gateway panel
      ["theme", 60, "settings"],
      ["danger-zone", 90, "settings"],
    ]);
    await host.deactivate("settings");
    expect(listSettingsSections().map((s) => s.id)).toEqual(["docs-extras-left", "docs-extras-right", "shortcuts", "library-hygiene"]);
  });

  it("Phase 8: the plugin mounts the consent overlay at the shell (and it goes with the plugin)", async () => {
    const { host } = boot();
    registerCorePlugins(host, [settings], new Set());
    await host.activateAll();
    expect(listOverlays().map((o) => [o.id, o.pluginId])).toContainEqual(["plugin-consent", "settings"]);
    await host.deactivate("settings");
    expect(listOverlays().some((o) => o.id === "plugin-consent")).toBe(false);
  });

  it("factoryReset needs the word, then clears bcv:* keys, the action log, run history and settings values — never secrets; clearSecrets needs its own word", async () => {
    settingsService.reset();
    // the unencrypted fallback store lives INSIDE broll-kernel, which the reset deletes — the secret must still survive (review round)
    settingsService.configure({ persistence: createIdbSettingsPersistence(), secrets: createIdbFallbackSecretStore() });
    settingsService.registerSettings("weather", "Weather", [
      { key: "city", type: "string", label: "City", description: "x" },
      { key: "apiKey", type: "secret", label: "API key", description: "x" },
    ]);
    await settingsService.load();
    await settingsService.set("weather", "city", "Paris");
    await settingsService.set("weather", "apiKey", "k");
    (globalThis as { localStorage?: unknown }).localStorage ??= (() => {
      const m = new Map<string, string>();
      return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null, clear: () => m.clear() };
    })();
    localStorage.setItem("bcv:engine-mode", "flow");
    localStorage.setItem("other:key", "1");
    const { bus, host } = boot();
    registerCorePlugins(host, [settings], new Set());
    await host.activateAll();
    expect(bus.getSpec("settings.factoryReset")!.agentVisible).toBe(false);

    runRegistry.createRun({ kind: "gen.image", label: "x" }); // the app singletons are what the reset clears
    await commandBus.dispatch("nope.nope");
    expect(commandBus.actionLog.entries().length).toBeGreaterThan(0);
    expect(await bus.dispatch("settings.factoryReset", { confirm: "nope" })).toMatchObject({ ok: false, error: { code: "BAD_PARAMS" } });
    expect(localStorage.getItem("bcv:engine-mode")).toBe("flow");

    const r = await bus.dispatch("settings.factoryReset", { confirm: "RESET" });
    expect(r.ok).toBe(true);
    expect(r.ok && r.value).toMatchObject({ deleted: expect.arrayContaining(["broll-kernel"]), failed: [] });
    expect(localStorage.getItem("bcv:engine-mode")).toBeNull();
    expect(localStorage.getItem("other:key")).toBe("1");
    expect(runRegistry.getRuns().active).toEqual([]);
    expect(commandBus.actionLog.entries()).toEqual([]);
    expect(settingsService.get("weather", "city")).toBeUndefined();
    expect(settingsService.has("weather", "apiKey")).toBe(true); // secrets survive the reset
    expect(await createIdbFallbackSecretStore().get("bcv/weather", "apiKey")).toBe("k"); // written back into the recreated store

    expect(await bus.dispatch("settings.clearSecrets", { confirm: "nope" })).toMatchObject({ ok: false, error: { code: "BAD_PARAMS" } });
    expect((await bus.dispatch("settings.clearSecrets", { confirm: "FORGET" })).ok).toBe(true);
    expect(settingsService.has("weather", "apiKey")).toBe(false);
  });

  it("a plugin-owned database joins the reset list with its closer; unregistering removes both", () => {
    const off = registerAppDatabase("broll-weather", async () => {});
    expect(allDatabases()).toContain("broll-weather");
    expect(registeredDbClosers()).toContain("broll-weather");
    off();
    expect(allDatabases()).not.toContain("broll-weather");
    expect(registeredDbClosers()).not.toContain("broll-weather");
  });

  it("settings.listPlugins reports a failed plugin with its error and what each plugin contributes", async () => {
    const { bus, host } = boot();
    host.register({ id: "broken", namespace: "broken", name: "Broken", version: "0.0.1", apiVersion: 1, contributes: {} }, () => {
      throw new KernelError("CONFIG_MISSING", "Broken needs a key.", "Set it.");
    });
    registerCorePlugins(host, [settings], new Set());
    await host.activateAll();
    const r = await bus.dispatch("settings.listPlugins", {});
    expect(r.ok).toBe(true);
    const rows = (r as { value: { id: string; status: string; error?: { code: string }; contributes: { tabs: number; commands: number } }[] }).value;
    expect(rows.find((p) => p.id === "broken")).toMatchObject({ status: "failed", error: { code: "CONFIG_MISSING" } });
    expect(rows.find((p) => p.id === "settings")).toMatchObject({ status: "active", contributes: { tabs: 1, commands: 3 } });
    expect(bus.getSpec("settings.listPlugins")!.agentVisible).toBe(true);
  });
});
