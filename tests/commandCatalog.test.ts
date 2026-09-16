/**
 * Docs currency (I14): the handbook command catalog names every registered
 * command. Regenerate it when this fails (see docs/handbook/command-catalog.md
 * header) — never delete a command from the docs to make it pass.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";

const CATALOG = import.meta.glob("/docs/handbook/command-catalog.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("handbook command catalog", () => {
  it("names every registered command", () => {
    const md = Object.values(CATALOG)[0];
    expect(md, "docs/handbook/command-catalog.md must exist").toBeTruthy();
    const bus = createCommandBus();
    registerCoreCommands(bus);
    const names = bus.listCommands().map((d) => d.name);
    const missing = names.filter((n) => !md.includes(`\`${n}\``));
    expect(missing).toEqual([]);
    expect(md).toContain(`_${names.length} commands.`);
  });

  it("names every command the core PLUGINS register too (marked *(plugin: id)*; the count line counts core only)", async () => {
    const md = Object.values(CATALOG)[0];
    const { createPluginHost } = await import("../src/kernel/plugins/host");
    const { createEventHub } = await import("../src/kernel/events/hub");
    const { createRunRegistry } = await import("../src/kernel/runs/runRegistry");
    const { createMediaService } = await import("../src/kernel/media/mediaService");
    const { createSettingsService } = await import("../src/kernel/services/settings");
    const { registerCorePlugins } = await import("../src/plugins/registerCore");
    const { resetUi } = await import("../src/kernel/registry/ui");
    const { resetSettingsSections } = await import("../src/kernel/registry/settingsSections");
    resetUi();
    resetSettingsSections();
    const bus = createCommandBus();
    registerCoreCommands(bus);
    const core = new Set(bus.listCommands().map((d) => d.name));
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
    registerCorePlugins(host, undefined, new Set());
    await host.activateAll();
    const pluginNames = bus.listCommands().map((d) => d.name).filter((n) => !core.has(n));
    expect(pluginNames.length).toBeGreaterThanOrEqual(10);
    const missing = pluginNames.filter((n) => !md.includes(`\`${n}\``));
    expect(missing).toEqual([]);
    for (const n of pluginNames) expect(md, n).toMatch(new RegExp("`" + n.replace(".", "\\.") + "`\\s*\\*\\(plugin: [a-z-]+\\)\\*"));
  }, 30_000); // activates every core plugin — ten of them now; under a running model the default 5 s is not enough (2026-09-16)
});
