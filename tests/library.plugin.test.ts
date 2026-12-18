/**
 * FP1-6 — the Library as a plugin: activation through the REAL host
 * registers the tab, the left-dock panel, the Inspector section, the
 * settings card and the six commands, and fills the seam core reads
 * through; disabling takes every one away and empties the seam without an
 * error; the seam's empty default is safe to call. The grep gate: nothing
 * under src/ outside the plugin folder imports it (only the plugin registry
 * names it) — core reaches the Library through src/state/libraryAccess.ts.
 */
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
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
import { useLibrary } from "../src/plugins/library/libraryStore";
import { LIBRARY_COLORS, type LibraryItem } from "../src/kernel/protocol/libraryTypes";
import "../src/canvas/nodeManifests";
import { canvasStore } from "../src/state/canvasStore";
import { SCHEMA_VERSION } from "../src/types";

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
  it("is a core plugin (registered before the provider), and its activation contributes the tab, the dock panel, the Inspector section, the settings card, six commands and the seam; disable removes them all", async () => {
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
    expect(host.list().find((p) => p.manifest.id === "library")?.status).toBe("disabled"); // disabled cleanly — not failed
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
    await host.setEnabled("library", false); // the registries are global: leave nothing for the next host in this file
  });

  it("the manifest declares what activate registers, in the plugin's namespace", () => {
    const m = library.manifest;
    expect(m.id).toBe("library");
    expect(m.namespace).toBe("library");
    expect(m.contributes.commands).toEqual(["library.addItemToCanvas", "library.assignItemFrame", "library.countUse", "library.describe", "library.describeQueue", "library.get", "library.list", "library.screenshotToCanvas", "library.search", "library.sendNodeToLibrary", "library.setItemEdit", "library.setItemMeta", "library.uses"]);
    expect(m.contributes.docs).toEqual({ entry: "docs/index.md", title: "Library" });
  });
});

const seed = (id: string, extra: Partial<LibraryItem>): LibraryItem => ({ id, hash: id, size: 10, locations: [], name: id, description: "", categories: [], tags: [], stars: 0, color: null, addedAt: 0, updatedAt: 0, ...extra });

describe("library.list / library.get (the agent's door, 2026-10-11)", () => {
  it("lists the items with the grid's grammar and the facts an agent needs, pages, answers the roots; get adds every path; an unknown id is NOT_FOUND", async () => {
    const { bus, host } = makeHost();
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    await vi.waitFor(() => expect(useLibrary.getState().ready).toBe(true));
    const roots = [
      { id: "r1", path: "C:\\broll", name: "broll", addedAt: 0 },
      { id: "rc", kind: "canvas" as const, path: "canvas://c1", name: "Canvas · one", addedAt: 0, projectId: "p" },
    ];
    useLibrary.setState({
      ready: true,
      roots,
      items: {
        br_a: seed("br_a", { name: "walter walks", mediaKind: "video", durationSec: 6, tags: ["broll", "coroner"], categories: ["b-roll"], stars: 3, addedAt: 3, locations: [{ rootId: "r1", relPath: "clips/walk.mp4" }] }),
        br_b: seed("br_b", { name: "morgue door", mediaKind: "video", durationSec: 4, tags: ["broll"], addedAt: 2, mediaBlobKey: "genvid:x", locations: [{ rootId: "rc", relPath: "sent/x" }], origin: { prompt: "a morgue door" } }),
        br_c: seed("br_c", { name: "sheet", mediaKind: "image", addedAt: 1, missing: true, locations: [{ rootId: "r1", relPath: "sheet.png" }] }),
      },
    } as never);
    const all = await bus.dispatch("library.list", {});
    if (!all.ok) throw new Error(all.error.message);
    const v = all.value as { items: { id: string; path: string | null; missing: boolean; mediaKind: string }[]; total: number; roots: { id: string; kind: string }[] };
    expect(v.total).toBe(3);
    expect(v.items.map((i) => i.id)).toEqual(["br_a", "br_b", "br_c"]); // newest added first
    expect(v.items[0].path).toBe("C:\\broll\\clips\\walk.mp4"); // the root walked, Windows separators kept
    expect(v.items[1].path).toBeNull(); // a canvas root names no disk file
    expect(v.items[2]).toMatchObject({ missing: true, mediaKind: "image" });
    expect(v.roots.map((r) => [r.id, r.kind])).toEqual([["r1", "fs"], ["rc", "canvas"]]);
    // the grid's grammar: #tag exact, words over name / description / tags / categories; kind; stars; paging
    const tagged = await bus.dispatch("library.list", { query: "#coroner" });
    expect(tagged.ok && (tagged.value as { items: { id: string }[] }).items.map((i) => i.id)).toEqual(["br_a"]);
    const words = await bus.dispatch("library.list", { query: "door", mediaKind: "video" });
    expect(words.ok && (words.value as { items: { id: string; origin: { prompt: string } }[] }).items.map((i) => [i.id, i.origin.prompt])).toEqual([["br_b", "a morgue door"]]);
    const starred = await bus.dispatch("library.list", { minStars: 3 });
    expect(starred.ok && (starred.value as { items: { id: string }[] }).items.map((i) => i.id)).toEqual(["br_a"]);
    const online = await bus.dispatch("library.list", { includeMissing: false });
    expect(online.ok && (online.value as { total: number }).total).toBe(2);
    const page = await bus.dispatch("library.list", { limit: 1, offset: 1 });
    expect(page.ok && (page.value as { items: { id: string }[]; total: number })).toMatchObject({ total: 3, items: [{ id: "br_b" }] });
    const one = await bus.dispatch("library.get", { itemId: "br_a" });
    expect(one.ok && (one.value as { paths: string[]; tags: string[] })).toMatchObject({ paths: ["C:\\broll\\clips\\walk.mp4"], tags: ["broll", "coroner"] });
    const none = await bus.dispatch("library.get", { itemId: "br_zzz" });
    expect(!none.ok && none.error.code).toBe("NOT_FOUND");
    await host.setEnabled("library", false);
  });
});

describe("library.setItemEdit / library.setItemMeta on a seeded store (review round)", () => {
  it("an image refuses, Out ≤ In refuses, an unknown id is NOT_FOUND, Out clamps to the clip's length, the whole clip at 1× clears the edit; the metadata patch is strict, trims and dedupes", async () => {
    const { bus, host } = makeHost();
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    await vi.waitFor(() => expect(useLibrary.getState().ready).toBe(true)); // activate kicked off the store's init — let it land before seeding, or its empty read wins
    useLibrary.setState({ ready: true, items: { br_v: seed("br_v", { mediaKind: "video", durationSec: 10 }), br_i: seed("br_i", { mediaKind: "image" }) } } as never);
    const fail = async (name: string, params: unknown) => {
      const r = await bus.dispatch(name, params);
      if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
      return r.error;
    };
    expect((await fail("library.setItemEdit", { itemId: "br_i", inSec: 0, outSec: 1 })).code).toBe("UNSUPPORTED_ITEM");
    expect((await fail("library.setItemEdit", { itemId: "br_v", inSec: 5, outSec: 5 })).code).toBe("BAD_PARAMS");
    expect((await fail("library.setItemEdit", { itemId: "br_v", inSec: 0, outSec: 1, speed: 0 })).code).toBe("BAD_PARAMS"); // the schema's range
    expect((await fail("library.setItemEdit", { itemId: "br_nope", inSec: 0, outSec: 1 })).code).toBe("NOT_FOUND");
    const clamped = await bus.dispatch("library.setItemEdit", { itemId: "br_v", inSec: 2, outSec: 99, speed: 2 });
    expect(clamped.ok && clamped.value).toEqual({ edit: { inSec: 2, outSec: 10, speed: 2 } });
    expect(useLibrary.getState().items.br_v.edit).toEqual({ inSec: 2, outSec: 10, speed: 2 });
    const whole = await bus.dispatch("library.setItemEdit", { itemId: "br_v", inSec: 0, outSec: 10 }); // speed defaults to 1
    expect(whole.ok && whole.value).toEqual({ edit: null });
    expect(useLibrary.getState().items.br_v.edit).toBeUndefined();
    expect("edit" in useLibrary.getState().items.br_v).toBe(true); // stored as undefined — the sidecar writer drops it

    const meta = await bus.dispatch("library.setItemMeta", { itemId: "br_v", patch: { name: "  Beach  ", tags: [" sun", "sun", "sea "], categories: ["b-roll"], stars: 5, color: LIBRARY_COLORS[0] } });
    expect(meta.ok).toBe(true);
    expect(useLibrary.getState().items.br_v).toMatchObject({ name: "Beach", tags: ["sun", "sea"], categories: ["b-roll"], stars: 5, color: LIBRARY_COLORS[0] });
    expect((await fail("library.setItemMeta", { itemId: "br_v", patch: { edit: { inSec: 0 } } })).code).toBe("BAD_PARAMS"); // strict: only the six metadata fields
    expect((await fail("library.setItemMeta", { itemId: "br_v", patch: { stars: 7 } })).code).toBe("BAD_PARAMS");
    expect((await fail("library.setItemMeta", { itemId: "br_v", patch: { color: "mauve" } })).code).toBe("BAD_PARAMS");
    expect((await fail("library.setItemMeta", { itemId: "br_v", patch: { name: "   " } })).code).toBe("BAD_PARAMS");
    const before = useLibrary.getState().items.br_v;
    expect((await bus.dispatch("library.setItemMeta", { itemId: "br_v", patch: {} })).ok).toBe(true);
    expect(useLibrary.getState().items.br_v).toBe(before); // an empty patch writes nothing
    await bus.dispatch("library.setItemMeta", { itemId: "br_v", patch: { color: null, description: "waves" } });
    expect(useLibrary.getState().items.br_v).toMatchObject({ color: null, description: "waves", name: "Beach", stars: 5 });
    await host.setEnabled("library", false);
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

describe("library.sendNodeToLibrary reads readiness as a FACT (the status standard R5, rebuild step S4b)", () => {
  it("a card whose media is not usable — a probe pending, unreadable, no bytes named — is NOT_READY; a card with no media is UNSUPPORTED_NODE", async () => {
    const { bus, host } = makeHost();
    host.register(library.manifest, library.activate, { trust: "core", origin: "bundled" });
    await host.activateAll();
    const at = { x: 0, y: 0 };
    canvasStore.getState().loadDoc({
      schemaVersion: SCHEMA_VERSION,
      id: "c-lib-ready",
      name: "ready",
      projectId: "p",
      viewport: { x: 0, y: 0, zoom: 1 },
      updatedAt: 0,
      edges: [],
      nodes: [
        { id: "probe", type: "asset", position: at, data: { kind: "video", name: "p.mp4", path: "C:/p.mp4", needsProbe: true } },
        { id: "broken", type: "asset", position: at, data: { kind: "image", name: "b.png", path: "C:/b.png", unreadable: true } },
        { id: "nobytes", type: "genVideo", position: at, data: { genId: "g", batchId: "b" } },
        { id: "note", type: "text", position: at, data: { text: "hi" } },
      ],
    } as never);
    for (const nodeId of ["probe", "broken", "nobytes"]) {
      const r = await bus.dispatch("library.sendNodeToLibrary", { nodeId });
      expect(r.ok, nodeId).toBe(false);
      if (!r.ok) expect(r.error.code, nodeId).toBe("NOT_READY");
    }
    const note = await bus.dispatch("library.sendNodeToLibrary", { nodeId: "note" });
    expect(!note.ok && note.error.code).toBe("UNSUPPORTED_NODE");
  });

  it("removeRoot deletes orphaned items (including blob-backed) from IndexedDB so they never reappear", async () => {
    const { loadLibrary, saveItems, saveRoot } = await import("../src/plugins/library/libraryStorage");
    const root = { id: "r_del", kind: "fs" as const, path: "C:/tmp_del", name: "tmp_del", addedAt: 1 };
    const keep = { id: "r_keep", kind: "fs" as const, path: "C:/tmp_keep", name: "tmp_keep", addedAt: 1 };
    const itOnly = seed("br_del_only", { locations: [{ rootId: "r_del", relPath: "a.mp4" }] });
    const itBlob = seed("br_del_blob", { mediaBlobKey: "blob:del", locations: [{ rootId: "r_del", relPath: "b.mp4" }] });
    const itBoth = seed("br_del_both", { locations: [{ rootId: "r_del", relPath: "c.mp4" }, { rootId: "r_keep", relPath: "c.mp4" }] });
    await saveRoot(root);
    await saveRoot(keep);
    await saveItems([itOnly, itBlob, itBoth]);
    useLibrary.setState({
      ready: true,
      roots: [root, keep],
      items: { br_del_only: itOnly, br_del_blob: itBlob, br_del_both: itBoth },
      selectedId: "br_del_only",
      editingId: "br_del_blob",
    });

    await useLibrary.getState().removeRoot("r_del");
    const st = useLibrary.getState();
    expect(Object.keys(st.items)).toEqual(["br_del_both"]);
    expect(st.items.br_del_both.locations.map((l) => l.rootId)).toEqual(["r_keep"]);
    expect(st.selectedId).toBeNull();
    expect(st.editingId).toBeNull();

    const persisted = await loadLibrary();
    expect(persisted.roots.some((r) => r.id === "r_del")).toBe(false);
    expect(persisted.items.some((i) => i.id === "br_del_only" || i.id === "br_del_blob")).toBe(false);
    expect(persisted.items.find((i) => i.id === "br_del_both")?.locations.map((l) => l.rootId)).toEqual(["r_keep"]);
  });
});
