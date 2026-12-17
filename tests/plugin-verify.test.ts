/**
 * The verify plugin's skeleton (scaffolded, then filled): the manifest the
 * kernel parser accepts — namespace `check`, no tab — and an activation that
 * registers its check.* commands and returns a no-op disposer.
 */
import { describe, it, expect } from "vitest";
import { activate, manifest } from "../src/plugins/verify";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";

describe("plugin verify", () => {
  it("has a well-formed manifest (the kernel parser accepts it)", () => {
    expect(manifest.id).toBe("verify");
    expect(manifest.namespace).toBe("check");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs?.entry).toBe("docs/index.md");
    expect(manifest.contributes.tabs).toBeUndefined();
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });

  it("activates on a fresh host", async () => {
    const hub = createEventHub();
    const bus = createCommandBus();
    const host = createPluginHost({
      bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    host.register(manifest, activate);
    await host.activateAll();
    expect(host.list()[0].status).toBe("active");
    expect(bus.listCommands({ namespace: "check" }).map((c) => c.name).sort()).toEqual([...manifest.contributes.commands!].sort());
    await host.deactivate("verify"); // the no-op disposer
    expect(host.list()[0].status).toBe("registered");
  });
});
