/**
 * The production plugin's skeleton (scaffolded, then filled): the manifest
 * the kernel parser accepts — namespace `plan`, the project-scoped Storyboard
 * tab, the plan.* commands — and an activation that needs NO IndexedDB
 * (this file has none): the store opens lazily, so a command answers a clean
 * NOT_AVAILABLE instead of the activation failing.
 */
import { describe, it, expect } from "vitest";
import { activate, manifest } from "../src/plugins/production";
import { parsePluginManifest } from "../src/kernel/protocol/manifests";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { createPluginHost } from "../src/kernel/plugins/host";

describe("plugin production", () => {
  it("has a well-formed manifest (the kernel parser accepts it)", () => {
    expect(manifest.id).toBe("production");
    expect(manifest.namespace).toBe("plan");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs?.entry).toBe("docs/index.md");
    expect(manifest.contributes.tabs).toEqual([{ id: "storyboard", title: "Storyboard", order: 12, scope: "project", icon: "Storyboard" }]);
    expect(manifest.contributes.commands).toEqual(["plan.list", "plan.get", "plan.playbooks", "plan.create", "plan.archive", "plan.importKit", "plan.importKitProject", "plan.importKitsBatch", "plan.approve", "plan.pick", "plan.redo", "plan.clearMark", "plan.setTrust", "plan.requestGate", "plan.passGate", "plan.confirmScript", "plan.stage", "plan.briefing", "plan.propose", "plan.validate", "plan.patch", "plan.generate", "plan.runChecks", "plan.cut", "plan.buildCanvas", "plan.showTake", "plan.takeChain", "plan.addNote", "plan.answerNote", "plan.closeNote", "plan.notes", "plan.setBrief", "plan.brief", "plan.addRefAd", "plan.refAds", "plan.setRefAd", "plan.claim", "plan.release", "plan.claims", "plan.repair", "plan.markReferenceFaulty", "plan.clearReferenceFault", "plan.takesFromReference"]);
    expect(manifest.contributes.inspectorSections).toEqual([{ id: "plan-chain", tab: "details", title: "From the plan", order: 2 }]); // the cards the plan drew say why they look the way they do
    expect(parsePluginManifest(manifest).ok).toBe(true);
  });

  it("activates on a fresh host", async () => {
    const hub = createEventHub();
    const bus = createCommandBus({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
    const host = createPluginHost({
      bus, hub, runs: createRunRegistry({ hub }), media: createMediaService(), settings: createSettingsService(),
      kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
      log: () => {}, toast: () => {}, blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
      nodeComponents: { register: () => () => {} },
      project: { current: () => "proj_1", subscribe: () => () => {} },
    });
    host.register(manifest, activate);
    await host.activateAll();
    expect(host.list()[0].status).toBe("active");
    expect((await bus.dispatch("plan.playbooks", {})).ok).toBe(true); // the playbooks are files in the bundle, not the store
    expect(await bus.dispatch("plan.list", {})).toMatchObject({ ok: false, error: { code: "NOT_AVAILABLE", message: "The plan store could not be opened." } });
  });
});
