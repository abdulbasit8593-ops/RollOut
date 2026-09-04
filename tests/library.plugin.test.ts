/**
 * FP1-6 — the Library as a plugin: activation through the REAL host
 * registers the tab, the left-dock panel, the Inspector section, the
 * settings card and the five commands, and fills the seam core reads
 * through; disabling takes every one away and empties the seam without an
 * error; the seam's empty default is safe to call. The grep gate: nothing
 * under src/ outside the plugin folder imports it (only the plugin registry
 * names it) — core reaches the Library through src/state/libraryAccess.ts.
 */
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import { createSettingsService } from "../src/kernel/services/settings";
import { listTabs, listSidebarPanels } from "../src/kernel/registry/ui";
import { listInspectorSections } from "../src/kernel/registry/inspectorSections";
import { listSettingsSections } from "../src/kernel/registry/settingsSections";
import { libraryAccess } from "../src/state/libraryAccess";
import { CORE_PLUGINS } from "../src/plugins/registerCore";
import * as library from "../src/plugins/library";
import "../src/canvas/nodeManifests";

const SOURCES = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function makeHost() {
  const bus = createCommandBus();
  registerCoreCommands(bus);
  bus.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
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
  return { bus, host };
}

describe("the Library plugin through the host", () => {
  it("is a core plugin (registered before the provider), and its activation contributes the tab, the dock panel, the Inspector section, the settings card, five commands and the seam; disable removes them all", async () => {
    expect(CORE_PLUGINS.map((p) => p.manifest.id)).toContain("library");
    expect(CORE_PLUGINS.map((p) => p.manifest.id).indexOf("library")).toBeLessThan(CORE_PLUGINS.map((p) => p.manifest.id).indexOf("google-flow-nodes"));
    const { bus, host } = makeHost();
    expect(libraryAccess().present).toBe(false);
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    expect(listTabs().find((t) => t.id === "library")).toMatchObject({ pluginId: "library", order: 20, scope: "global" });
    expect(listSidebarPanels().find((p) => p.id === "library")).toMatchObject({ pluginId: "library", order: 20 });
    expect(listInspectorSections().find((s) => s.id === "library-meta")).toMatchObject({ pluginId: "library", tab: "details" });
    expect(listSettingsSections().find((s) => s.id === "library-hygiene")).toMatchObject({ pluginId: "library" });
    for (const c of library.manifest.contributes.commands!) expect(bus.getSpec(c), c).toBeDefined();
    expect(bus.getSpec("library.setItemEdit")).toMatchObject({ agentVisible: true, undo: "none" });
    expect(libraryAccess().present).toBe(true);
    expect(libraryAccess().EmbedView).not.toBeNull();
    await host.setEnabled("library", false);
    expect(listTabs().some((t) => t.id === "library")).toBe(false);
    expect(listSidebarPanels().some((p) => p.id === "library")).toBe(false);
    expect(listInspectorSections().some((s) => s.id === "library-meta")).toBe(false);
    expect(listSettingsSections().some((s) => s.id === "library-hygiene")).toBe(false);
    expect(bus.getSpec("library.addItemToCanvas")).toBeUndefined();
    expect(libraryAccess().present).toBe(false);
    // the empty seam is safe for every core caller
    const empty = libraryAccess();
    await expect(empty.store.getState().init()).resolves.toBeUndefined();
    expect(empty.store.getState().items).toEqual({});
    expect(() => empty.store.getState().updateItem("x", { name: "y" })).not.toThrow();
    expect(empty.useItemSrc(undefined, [])).toBeNull();
    expect(empty.EmbedView).toBeNull();
    await expect(empty.takeScreenshot(null, null)).resolves.toBeUndefined();
    await host.setEnabled("library", true);
    expect(listTabs().some((t) => t.id === "library")).toBe(true);
    expect(libraryAccess().present).toBe(true);
  });

  it("the manifest declares what activate registers, in the plugin's namespace", () => {
    const m = library.manifest;
    expect(m.id).toBe("library");
    expect(m.namespace).toBe("library");
    expect(m.contributes.commands).toEqual(["library.addItemToCanvas", "library.assignItemFrame", "library.screenshotToCanvas", "library.sendNodeToLibrary", "library.setItemEdit"]);
    expect(m.contributes.docs).toEqual({ entry: "docs/index.md", title: "Library" });
  });
});

describe("the grep gate: core never imports the plugin", () => {
  it("no src/ file outside src/plugins/library imports it (the plugin registry excepted); core reaches it through src/state/libraryAccess.ts; the data model lives in the kernel protocol", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([path]) => !path.startsWith("/src/plugins/library/") && path !== "/src/plugins/registerCore.ts")
      .filter(([, src]) => /from\s+["'][^"']*plugins\/library[^"']*["']|import\(\s*["'][^"']*plugins\/library/.test(src))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
    expect(Object.keys(SOURCES).some((p) => p.startsWith("/src/library/"))).toBe(false); // the old folder is gone
    for (const f of ["/src/docs/DocsView.tsx", "/src/docs/canvasBuilder.ts", "/src/inspector/nodeEdits.ts", "/src/media/Fullscreen.tsx", "/src/commands/defs/bridges.ts"]) {
      expect(SOURCES[f], f).toContain("libraryAccess");
    }
    expect(SOURCES["/src/kernel/protocol/libraryTypes.ts"]).toContain("export interface LibraryItem");
    expect(SOURCES["/src/plugins/library/types.ts"]).toContain('export * from "../../kernel/protocol/libraryTypes"');
    // the editor is gone (F18): the pane is MediaView + the shared form; nothing mounts a Library editor
    expect(Object.keys(SOURCES)).not.toContain("/src/plugins/library/Timeline.tsx");
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"]).not.toContain("function Editor(");
    expect(SOURCES["/src/plugins/library/LibraryView.tsx"]).toContain("<ItemPreview />");
    expect(SOURCES["/src/plugins/library/ItemPreview.tsx"]).toContain('run("library.setItemEdit"');
    expect(SOURCES["/src/inspector/register.ts"]).not.toContain("library-meta");
    expect(SOURCES["/src/sidebar/register.ts"]).not.toContain("LibraryPanel");
    expect(SOURCES["/src/plugins/hostWiring.ts"]).not.toContain('id: "library"');
  });
});
