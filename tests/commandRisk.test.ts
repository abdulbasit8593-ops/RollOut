/**
 * FR-AGT-07: every command says what it may do to the world. A command registered on a host with every core plugin
 * active declares a `risk` in COMMAND_RISKS — read (only looks), change (changes something on this computer), spend
 * (costs money) or outward (sends something outside this computer). The agent door's roles decide by this label.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { COMMAND_RISKS } from "../src/kernel/protocol/commands";
import { registerCoreCommands } from "../src/commands/registerCore";

describe("the risk label", () => {
  it("FR-AGT-07: every registered command declares read, change, spend or outward", async () => {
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
    registerCorePlugins(host, undefined, new Set()); // every core plugin, the retired ones included
    await host.activateAll();
    const all = bus.listCommands();
    expect(all.length).toBeGreaterThan(200);
    const unlabelled = all.filter((d) => !(COMMAND_RISKS as readonly string[]).includes(d.risk ?? "")).map((d) => d.name);
    expect(unlabelled).toEqual([]);
    // a spend command names its price; the bus already refuses a read that can undo or is structural
    for (const d of all.filter((x) => x.risk === "spend")) expect(bus.getSpec(d.name)?.price, d.name).toBeTypeOf("function");
  }, 30_000); // activates every core plugin
});
