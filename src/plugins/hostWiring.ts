/**
 * App-side wiring of the plugin host (Phase 7, J15): the kernel host gets its
 * adapters here — the bus, the hub, the run registry, the media service, the
 * settings service, the Terminal as the log sink, `useApp.toast`, the blob
 * store, the node component registry and the KernelApi picks. The three
 * unconverted core tabs (Documents, Canvas, Library) are registered here as
 * `core` contributions so the TopBar renders every tab from one list.
 */
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { runRegistry } from "../kernel/runs/runRegistry";
import { mediaService } from "../kernel/media/mediaService";
import { createPluginHost, type PluginHost } from "../kernel/plugins/host";
import { registerTab } from "../kernel/registry/ui";
import { settingsService } from "../state/settingsWiring";
import { term } from "../terminal/terminalStore";
import { useApp } from "../state/appStore";
import { getStorage } from "../storage/storage";
import { registerNodeComponent, invalidateNodeTypesTable } from "../canvas/nodeComponents";
import { kernel } from "../commands/kernelWiring";
import { DocsView } from "../docs/DocsView";
import { LibraryView } from "../library/LibraryView";
import { PromptsView } from "../prompts/PromptsView";
import { ProcessesView } from "../processes/ProcessesView";
import { SettingsView } from "../docs/SettingsView";

export const pluginHost: PluginHost = createPluginHost({
  bus: commandBus,
  hub: eventHub,
  runs: runRegistry,
  media: mediaService,
  settings: settingsService,
  kernel: { getRuns: (o) => kernel.getRuns(o), getSnapshot: () => kernel.getSnapshot() },
  log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
  toast: (msg, level) => useApp.getState().toast(level === "error" ? `⚠ ${msg}` : msg),
  blobs: {
    get: (key) => getStorage().getPoster(key),
    set: (key, blob) => getStorage().setPoster(key, blob),
    delete: (key) => getStorage().deletePoster(key),
  },
  // core plugins keep the prefixes their users' data already lives under
  legacyBlobPrefixes: { prompts: ["promptimg:"] },
  nodeComponents: {
    register: (name, component) => {
      const off = registerNodeComponent(name, component);
      invalidateNodeTypesTable();
      return off;
    },
  },
});

// the unconverted core tabs — Documents and Canvas are project-scoped, the Library is global.
// The canvas has no component here: the shell keeps it always-mounted-hidden (I9).
registerTab({ id: "docs", title: "Documents", order: 10, scope: "project", icon: "FileText", component: DocsView, pluginId: "core" });
registerTab({ id: "canvas", title: "Canvas", order: 20, scope: "project", icon: "Workflow", component: null, pluginId: "core" });
registerTab({ id: "library", title: "Library", order: 20, scope: "global", icon: "LibraryBig", component: LibraryView, pluginId: "core" });
// until their plugins land (P7.5 Tasks 4-6) the three converted tabs are registered here as core
registerTab({ id: "prompts", title: "Prompts", order: 10, scope: "global", icon: "BookOpen", component: PromptsView, pluginId: "core" });
registerTab({ id: "processes", title: "Processes", order: 30, scope: "global", icon: "Activity", component: ProcessesView, pluginId: "core" });
registerTab({ id: "settings", title: "Settings", order: 40, scope: "global", icon: "Settings", iconOnly: true, component: SettingsView, pluginId: "core" });

/** Activate every registered plugin with a boot trace; never throws (the host contains each failure). */
export async function activatePlugins(): Promise<void> {
  const t0 = performance.now();
  await pluginHost.activateAll();
  const list = pluginHost.list();
  const failed = list.filter((p) => p.status === "failed");
  term.info("boot", `plugins ready in ${Math.round(performance.now() - t0)} ms — ${list.filter((p) => p.status === "active").length} active${failed.length ? `, ${failed.length} FAILED (${failed.map((p) => p.manifest.id).join(", ")})` : ""}`);
}
