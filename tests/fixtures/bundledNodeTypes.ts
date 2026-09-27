/**
 * Every BUNDLED node type, armed the way the app arms it: the four core
 * manifests (nodeManifests), the generators (tests/setup.ts arms the
 * provider), and the plugins that contribute node types (python-models,
 * sequence-node — studio first, the sequence card imports its stores) through
 * a real plugin host whose `nodeComponents` door is the app's component
 * registry — so a test can ask whether every manifest's component names
 * resolve. Used by the node standard's manifest and grep ratchets.
 */
import "fake-indexeddb/auto";
import type { NodeTypeManifest } from "../../src/kernel/protocol/manifests";
import { createCommandBus } from "../../src/kernel/commands/bus";
import { registerCoreCommands } from "../../src/commands/registerCore";
import { createPluginHost } from "../../src/kernel/plugins/host";
import { eventHub } from "../../src/kernel/events/hub";
import { createRunRegistry } from "../../src/kernel/runs/runRegistry";
import { createMediaService } from "../../src/kernel/media/mediaService";
import { createSettingsService } from "../../src/kernel/services/settings";
import { resetUi } from "../../src/kernel/registry/ui";
import { resetInspectorSections } from "../../src/kernel/registry/inspectorSections";
import { listNodeTypes } from "../../src/kernel/registry/nodeTypes";
import { canvasStore } from "../../src/state/canvasStore";
import { useProjects } from "../../src/projects/projectsStore";
import { registerNodeComponent } from "../../src/canvas/nodeComponents";
import * as studio from "../../src/plugins/studio";
import * as sequenceNode from "../../src/plugins/sequence-node";
import * as pythonModels from "../../src/plugins/python-models";
import { resetStudioForTests } from "../../src/plugins/studio/store";
import "../../src/canvas/nodeManifests";

export interface ArmedBundle {
  /** every registered node type once the bundled plugins are active */
  manifests: NodeTypeManifest[];
  disarm(): Promise<void>;
}

export async function armBundledNodeTypes(): Promise<ArmedBundle> {
  resetUi();
  resetInspectorSections();
  resetStudioForTests();
  useProjects.setState({ activeId: "p-bundle" });
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }), emit: (name, payload, ctx) => void eventHub.emit(name as never, payload, ctx) });
  const host = createPluginHost({
    bus,
    hub: eventHub,
    runs: createRunRegistry({ hub: eventHub }),
    media: createMediaService({ poolNodes: () => canvasStore.getState().nodes as never }),
    settings: createSettingsService(),
    kernel: { getRuns: () => ({ active: [], recent: [] }), getSnapshot: () => ({}) as never },
    log: () => {},
    toast: () => {},
    blobs: { get: async () => null, set: async () => {}, delete: async () => {} },
    nodeComponents: { register: (name, comp) => registerNodeComponent(name, comp) },
  });
  host.register(pythonModels.manifest, pythonModels.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(studio.manifest, studio.activate, { trust: "core", origin: "bundled", enabled: true });
  host.register(sequenceNode.manifest, sequenceNode.activate, { trust: "core", origin: "bundled", enabled: true });
  await host.activateAll();
  return {
    manifests: listNodeTypes(),
    async disarm() {
      await host.deactivate("sequence-node");
      await host.deactivate("studio");
      await host.deactivate("python-models");
    },
  };
}
