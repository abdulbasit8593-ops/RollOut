/**
 * The knowledge plugin's skeleton (scaffolded, then filled): the manifest the
 * kernel parser accepts — namespace `knowledge`, the global Knowledge tab —
 * and an activation on a host with no IndexedDB.
 */
import { describe, it, expect } from "vitest";
import { activate, manifest } from "../src/plugins/knowledge";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";
import { listTabs, resetUi } from "../src/kernel/registry/ui";

describe("plugin knowledge", () => {
  it("has a well-formed manifest (the kernel parser accepts it)", () => {
    expect(manifest.id).toBe("knowledge");
    expect(manifest.namespace).toBe("knowledge");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs?.entry).toBe("docs/index.md");
    expect(manifest.contributes.tabs).toEqual([{ id: "knowledge", title: "Knowledge", order: 25, scope: "global", icon: "Knowledge" }]);
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });

  it("activates on a fresh host", async () => {
    resetUi();
    const hub = createEventHub();
    const host = createPluginHost({
      bus: createCommandBus(), hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
    });
    host.register(manifest, activate);
    await host.activateAll();
    expect(host.list()[0].status).toBe("active");
    expect(listTabs().map((t) => t.id)).toEqual(["knowledge"]);
  });
});
