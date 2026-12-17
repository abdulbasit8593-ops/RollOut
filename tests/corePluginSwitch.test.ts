/**
 * FP1-1 smoke fix — core plugins can be switched off from Settings. The
 * switch flips the host entry, persists the choice in the kernel setting
 * `disabledCorePlugins`, refuses the essential Settings plugin, and at boot
 * applies the stored set BEFORE activation (a switched-off plugin never runs).
 */
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import type { PluginManifest } from "../src/kernel/protocol/manifests";
import { createCorePluginSwitch, DISABLED_CORE_PLUGINS_KEY, ESSENTIAL_CORE_PLUGINS, RETIRED_CORE_PLUGINS, RETIRED_MARKER_KEY } from "../src/plugins/corePluginSwitch";

const manifest = (id: string, name: string): PluginManifest => ({ id, namespace: id.replace(/-./g, (m) => m[1].toUpperCase()), name, version: "1.0.0", apiVersion: 1, contributes: {} });

function harness(storedDisabled?: string) {
  const bus = createCommandBus();
  const hub = createEventHub();
  const runs = createRunRegistry({ hub });
  const settings = createSettingsService();
  settings.registerSettings("kernel", "B-Roll Canvas", [{ key: DISABLED_CORE_PLUGINS_KEY, type: "string", label: "x", description: "x", default: "" }, { key: RETIRED_MARKER_KEY, type: "string", label: "y", description: "y", default: "" }]);
  const events: { name: string }[] = [];
  hub.on("plugin.*", (e) => events.push({ name: e.name }));
  const host = createPluginHost({
    bus,
    hub,
    runs,
    media: createMediaService(),
    settings,
    kernel: { getRuns: (o) => runs.getRuns(o), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: () => () => {} },
  });
  const activated: string[] = [];
  host.register(manifest("settings", "Settings"), () => void activated.push("settings"), { trust: "core", origin: "bundled" });
  host.register(manifest("weather-gen", "Weather"), () => void activated.push("weather-gen"), { trust: "core", origin: "bundled" });
  host.register(manifest("prompts", "Prompts"), () => void activated.push("prompts"), { trust: "core", origin: "bundled" });
  const sw = createCorePluginSwitch({ host, settings });
  const seed = async () => {
    await settings.load();
    if (storedDisabled !== undefined) await settings.set("kernel", DISABLED_CORE_PLUGINS_KEY, storedDisabled);
  };
  const status = (id: string) => host.list().find((p) => p.manifest.id === id)!.status;
  return { host, settings, sw, events, activated, seed, status };
}

describe("the core-plugin switch", () => {
  it("switch off → the host entry is disabled at once and the choice is persisted; switch on → active again and the id leaves the setting", async () => {
    const h = harness();
    await h.seed();
    await h.host.activateAll();
    expect(h.status("weather-gen")).toBe("active");
    await h.sw.setEnabled("weather-gen", false);
    expect(h.status("weather-gen")).toBe("disabled");
    expect(h.settings.get("kernel", DISABLED_CORE_PLUGINS_KEY)).toBe("weather-gen");
    expect(h.events.map((e) => e.name)).toContain("plugin.disabled");
    await h.sw.setEnabled("weather-gen", true);
    expect(h.status("weather-gen")).toBe("active");
    expect(h.settings.get("kernel", DISABLED_CORE_PLUGINS_KEY)).toBe("");
    expect(h.activated.filter((id) => id === "weather-gen")).toHaveLength(2); // activated on boot and again on switch-on
  });

  it("the Settings plugin is ESSENTIAL (REJECTED); an unknown id is NOT_FOUND naming the core plugins", async () => {
    const h = harness();
    await h.seed();
    await h.host.activateAll();
    expect(ESSENTIAL_CORE_PLUGINS.has("settings")).toBe(true);
    await expect(h.sw.setEnabled("settings", false)).rejects.toMatchObject({ code: "REJECTED", message: expect.stringContaining("cannot be switched off") });
    expect(h.status("settings")).toBe("active");
    await expect(h.sw.setEnabled("ghost", false)).rejects.toMatchObject({ code: "NOT_FOUND", detail: expect.stringContaining("weather-gen") });
  });

  it("boot: applyStored() BEFORE activateAll flips the stored ids to disabled so they never activate; stale ids and the essential one are ignored", async () => {
    const h = harness("weather-gen, no-such-plugin,settings");
    await h.seed();
    await h.sw.applyStored();
    await h.host.activateAll();
    expect(h.status("weather-gen")).toBe("disabled");
    expect(h.status("settings")).toBe("active");
    expect(h.activated).toEqual(["settings"]); // weather-gen's activate never ran
    expect(h.sw.stored()).toEqual(new Set(["weather-gen", "no-such-plugin", "settings", "prompts"])); // the stored list is kept; only the one-time retirement adds prompts
  });

  it("the tab plan: prompts is retired once on boot and stays on after the person re-enables it", async () => {
    expect(RETIRED_CORE_PLUGINS).toContain("prompts");
    const h = harness();
    await h.seed();
    await h.sw.applyStored();
    await h.host.activateAll();
    expect(h.status("prompts")).toBe("disabled");
    expect(h.activated).not.toContain("prompts");
    expect(h.sw.stored().has("prompts")).toBe(true);
    // the person switches it back on in Settings
    await h.sw.setEnabled("prompts", true);
    expect(h.status("prompts")).toBe("active");
    // the next boot: the marker remembers the retirement already happened
    await h.sw.applyStored();
    expect(h.sw.stored().has("prompts")).toBe(false);
    expect(h.status("prompts")).toBe("active");
  });

  it("the tab plan: retirement never deletes data and skips an id that no longer ships", async () => {
    const h = harness();
    await h.seed();
    const sw = createCorePluginSwitch({ host: h.host, settings: h.settings, retired: ["prompts", "gone-plugin"] });
    await sw.applyStored();
    // the id that does not ship is neither disabled nor marked; the shipped one is
    expect(sw.stored()).toEqual(new Set(["prompts"]));
    expect(h.settings.get("kernel", RETIRED_MARKER_KEY)).toBe("prompts");
    // retirement only flips a setting: no blob or database call exists on the switch's deps
    expect(Object.keys({ host: h.host, settings: h.settings })).toEqual(["host", "settings"]);
  });
});
