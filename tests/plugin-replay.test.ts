/**
 * The replay plugin's skeleton (scaffolded, then filled): the manifest the
 * kernel parser accepts — namespace `replay`, no tab, its three declared
 * settings with their defaults — and an activation that registers nothing
 * yet (the provider arrives in a later step) and returns a no-op disposer.
 */
import { describe, it, expect } from "vitest";
import { activate, manifest } from "../src/plugins/replay";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";

describe("plugin replay", () => {
  it("has a well-formed manifest (the kernel parser accepts it)", () => {
    expect(manifest.id).toBe("replay");
    expect(manifest.namespace).toBe("replay");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs?.entry).toBe("docs/index.md");
    expect(manifest.contributes.tabs).toBeUndefined();
    expect(manifest.contributes.settings?.map((s) => [s.key, s.type, s.label, s.default])).toEqual([
      ["sourcePath", "string", "Recorded kit folder", ""],
      ["creditsPerVideo", "number", "Simulated credits per video", 10],
      ["creditsPerImage", "number", "Simulated credits per image", 0],
    ]);
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });

  it("activates on a fresh host", async () => {
    const hub = createEventHub();
    const bus = createCommandBus();
    const settings = createSettingsService();
    const host = createPluginHost({
      bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings,
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    host.register(manifest, activate);
    await host.activateAll();
    expect(host.list()[0].status).toBe("active");
    expect(settings.get("replay", "creditsPerVideo")).toBe(10); // Settings shows the form from the declared specs
    expect(settings.get("replay", "sourcePath")).toBe("");
    expect(bus.listCommands({ namespace: "replay" })).toEqual([]); // the provider and its commands arrive in a later step
    await host.deactivate("replay");
    expect(host.list()[0].status).toBe("registered");
  });
});
