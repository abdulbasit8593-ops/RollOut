/**
 * FP1-5 — the bottom dock. Characterization FIRST: with the core manifests
 * and the provider armed, the registry yields exactly the buttons the old
 * hand-written dock had, in its order, with its commands (Note · Image Gen ·
 * Video Gen · Import — the cursor tools live in the zoom pill). Then the
 * contribution: the manifest shape, the user's layout (hide / reorder,
 * garbage tolerated), a plugin's node type adding and removing its button
 * LIVE, and the grep gate: the dock and the drag hold no node entry or type
 * literal of their own.
 */
import { afterEach, describe, expect, it } from "vitest";
import { NodeTypeManifestSchema, type NodeTypeManifest } from "../src/kernel/protocol/manifests";
import { listNodeTypes, onNodeTypesChanged, registerNodeType, unregisterNodeType } from "../src/kernel/registry/nodeTypes";
import { DOCK_ITEMS_KEY, allDockItems, dockItemsFrom, isDockLayoutEvent, parseDockConfig } from "../src/canvas/dockItems";
import { createMemorySettingsPersistence, createSettingsService } from "../src/kernel/services/settings";
import { createMemorySecretStore } from "../src/kernel/services/secrets";
import { createCommandBus } from "../src/kernel/commands/bus";
import { createPluginHost } from "../src/kernel/plugins/host";
import { createEventHub } from "../src/kernel/events/hub";
import { createRunRegistry } from "../src/kernel/runs/runRegistry";
import { createMediaService } from "../src/kernel/media/mediaService";
import type { PluginManifest } from "../src/kernel/protocol/manifests";
import { generatorTypeId } from "../src/plugins/gen-kit/nodeTypes";
import "../src/canvas/nodeManifests";

const SOURCES = import.meta.glob("/src/canvas/{DockBar.tsx,CursorTools.tsx,dockDrag.ts,dockItems.ts,dockSettings.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const NONE = { hidden: [], order: [] };
const flat = (groups: ReturnType<typeof dockItemsFrom>) => groups.flatMap((g) => g.map((i) => `${i.group}:${i.label}:${i.command}`));

afterEach(() => {
  if (listNodeTypes().some((m) => m.id === "weather.card")) unregisterNodeType("weather.card");
});

describe("characterization: the dock the app had", () => {
  it("the registry yields the old dock exactly — Note (tools) | Image Gen · Video Gen (generate, draggable) | Import — with the old commands", () => {
    const groups = dockItemsFrom(listNodeTypes(), NONE);
    expect(flat(groups)).toEqual(["tools:Note:canvas.addTextNote", `generate:Image Gen:canvas.addGenerator`, `generate:Video Gen:canvas.addGenerator`, "import:Import:canvas.importViaPicker"]);
    const [tools, generate, imp] = groups;
    expect(tools[0].draggable).toBe(false);
    expect(generate.map((i) => i.params)).toEqual([{ kind: generatorTypeId("image") }, { kind: generatorTypeId("video") }]); // the type ids come from the catalog, never spelled
    expect(generate.every((i) => i.draggable)).toBe(true);
    expect(imp[0]).toMatchObject({ typeId: "asset", icon: "Upload", draggable: false });
    expect(tools[0]).toMatchObject({ typeId: "text", icon: "StickyNote" });
  });
});

describe("the contribution", () => {
  it("ui.dock validates: a lucide name, a label, a kebab group, a namespaced command; unknown keys and a bad command are refused", () => {
    const base = listNodeTypes().find((m) => m.id === "text")!;
    const ok = (dock: unknown) => NodeTypeManifestSchema.safeParse({ ...base, ui: { ...base.ui, dock } }).success;
    expect(ok({ icon: "Wand2", label: "Cast", group: "generate", command: "weather.addCard" })).toBe(true);
    expect(ok({ icon: "Wand2", label: "Cast", group: "Generate!", command: "weather.addCard" })).toBe(false);
    expect(ok({ icon: "Wand2", label: "Cast", group: "generate", command: "addcard" })).toBe(false);
    expect(ok({ icon: "Wand2", label: "Cast", group: "generate", command: "weather.addCard", colour: "red" })).toBe(false);
    expect(ok(undefined)).toBe(true); // no button is fine
  });

  it("the user's layout hides and reorders; garbage in the setting is ignored; hidden items still list for Settings", () => {
    const manifests = listNodeTypes();
    expect(parseDockConfig("")).toEqual(NONE);
    expect(parseDockConfig("not json")).toEqual(NONE);
    expect(parseDockConfig(JSON.stringify({ hidden: ["text", 5], order: "x" }))).toEqual({ hidden: ["text"], order: [] });
    const hidden = dockItemsFrom(manifests, { hidden: ["text", "asset"], order: [] });
    expect(flat(hidden).map((s) => s.split(":")[1])).toEqual(["Image Gen", "Video Gen"]);
    const reordered = dockItemsFrom(manifests, { hidden: [], order: ["asset", generatorTypeId("video")!] });
    expect(flat(reordered).map((s) => s.split(":")[1])).toEqual(["Import", "Video Gen", "Image Gen", "Note"]); // listed ids first in that order, the rest after in declared order — and a group stays together (Image Gen joins Video Gen's group)
    expect(reordered.map((g) => g[0].group)).toEqual(["import", "generate", "tools"]);
    const all = allDockItems(manifests, { hidden: ["text"], order: [] });
    expect(all.find((i) => i.typeId === "text")?.hidden).toBe(true);
    expect(all.length).toBe(4);
  });

  it("a plugin's node type adds its button live and takes it away on unregister (the registry notifies)", () => {
    const fires: number[] = [];
    const off = onNodeTypesChanged(() => fires.push(1));
    const card: NodeTypeManifest = {
      id: "weather.card",
      name: "Weather card",
      category: "generators",
      ports: [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Card" }],
      defaults: {},
      agent: { description: "a test" },
      ui: { component: "WeatherNode", dock: { icon: "Sparkles", label: "Weather", group: "generate", order: 30, command: "weather.addCard", params: { city: "Lahore" } } },
    };
    registerNodeType(card);
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).toContain("generate:Weather:weather.addCard");
    expect(dockItemsFrom(listNodeTypes(), NONE)[1].map((i) => i.label)).toEqual(["Image Gen", "Video Gen", "Weather"]); // order 30 after 10 and 20, same group
    unregisterNodeType("weather.card");
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).not.toContain("generate:Weather:weather.addCard");
    expect(fires.length).toBeGreaterThanOrEqual(2);
    off();
  });

  it("through the REAL host: a plugin's node type adds its dock button on activate, setEnabled(false) removes it, re-enable restores it (the disposer chain host → ctx → registry → onNodeTypesChanged)", async () => {
    const bus = createCommandBus();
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
    const manifest: PluginManifest = { id: "weather", namespace: "weather", name: "Weather", version: "1.0.0", apiVersion: 1, contributes: {} };
    const card: NodeTypeManifest = {
      id: "weather.card",
      name: "Weather card",
      category: "generators",
      ports: [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Card" }],
      defaults: {},
      agent: { description: "a test" },
      ui: { component: "WeatherNode", dock: { icon: "Sparkles", label: "Weather", group: "generate", order: 30, command: "weather.addCard" } },
    };
    const fires: number[] = [];
    const off = onNodeTypesChanged(() => fires.push(1));
    host.register(manifest, (ctx) => void ctx.nodeTypes.register(card, { WeatherNode: () => null }), { trust: "core", origin: "bundled" });
    await host.activateAll();
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).toContain("generate:Weather:weather.addCard");
    await host.setEnabled("weather", false);
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).not.toContain("generate:Weather:weather.addCard");
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).toHaveLength(4); // the core dock is untouched
    await host.setEnabled("weather", true);
    expect(flat(dockItemsFrom(listNodeTypes(), NONE))).toContain("generate:Weather:weather.addCard");
    expect(fires.length).toBeGreaterThanOrEqual(3);
    off();
    await host.setEnabled("weather", false);
  });

  it("the dock's settings.changed predicate matches the payload the REAL settings service emits for kernel.dockItems, and nothing else", async () => {
    const events: unknown[] = [];
    const svc = createSettingsService({ persistence: createMemorySettingsPersistence(), secrets: createMemorySecretStore(), emit: (_n, p) => void events.push(p) });
    svc.registerSettings("kernel", "Kernel", [{ key: DOCK_ITEMS_KEY, type: "string", label: "Dock items", description: "the layout", default: "" }]);
    await svc.load();
    await svc.set("kernel", DOCK_ITEMS_KEY, JSON.stringify({ hidden: ["text"], order: [] }));
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toHaveLength(1);
    expect(isDockLayoutEvent(events[0])).toBe(true);
    expect(isDockLayoutEvent({ pluginId: "kernel", key: "other" })).toBe(false);
    expect(isDockLayoutEvent({ pluginId: "weather", key: DOCK_ITEMS_KEY })).toBe(false);
    expect(isDockLayoutEvent(undefined)).toBe(false);
  });

  it("grep gate: the dock and the drag hold no node entry or type literal; every button is a command; Settings writes through settings.set", () => {
    const bar = SOURCES["/src/canvas/DockBar.tsx"];
    expect(bar).toContain("useDockGroups()");
    expect(bar).not.toMatch(/flow\.|imageGen|videoGen|addTextNote|importViaPicker|addGenerator/); // nothing hand-written
    expect(bar).not.toContain("tool.set"); // the cursor tools are CursorTools' (the zoom pill), never the dock's — the strip hides the dock, never them
    expect(bar).toContain("run(item.command, item.params)");
    const tools = SOURCES["/src/canvas/CursorTools.tsx"];
    for (const t of ["select", "hand", "zoom"]) expect(tools, t).toContain(`run("tool.set", { tool: "${t}" })`); // every cursor tool is a command (I18)
    const drag = SOURCES["/src/canvas/dockDrag.ts"];
    expect(drag).not.toMatch(/flow\.|imageGen|videoGen|Image Gen|Video Gen/);
    expect(drag).toContain("dispatch(item.command, { ...item.params, pos:");
    expect(SOURCES["/src/canvas/dockSettings.tsx"]).toContain('run("settings.set", { pluginId: "kernel", key: DOCK_ITEMS_KEY');
  });
});
