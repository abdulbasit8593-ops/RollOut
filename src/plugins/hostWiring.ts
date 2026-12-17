/**
 * App-side wiring of the plugin host (Phase 7, J15): the kernel host gets its
 * adapters here — the bus, the hub, the run registry, the media service (with
 * the URL, picture and waveform hooks), the graph index's node-facts registry, the
 * settings service, the Terminal as the log sink, `useApp.toast`, the blob
 * store, the node component registry and the KernelApi picks — and it arms
 * the stale ticker (a 15 s refreshStale that exists only while runs do). The two
 * unconverted core tabs (Documents, Canvas) are registered here as
 * `core` contributions so the TopBar renders every tab from one list.
 */
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import { runRegistry } from "../kernel/runs/runRegistry";
import { armStaleTicker } from "../canvas/status/staleTicker";
import { mediaService } from "../kernel/media/mediaService";
import { useMediaUrl } from "../media/useMediaUrl";
import { usePeaks, usePicture } from "../media/card/usePicture";
import { registerNodeFacts } from "../state/canvasIndex";
import { createPluginHost, type PluginHost } from "../kernel/plugins/host";
import { registerTab } from "../kernel/registry/ui";
import { configureExecutorRunner } from "../kernel/registry/executors";
import { activeTheme, applyTheme, configureThemeApplier, getTheme } from "../kernel/registry/themes";
import { registerBuiltInThemes } from "../theme/themes";
import { settingsService } from "../state/settingsWiring";
import { term } from "./terminal/store";
import { useApp } from "../state/appStore";
import { confirmDialog, openDialog, promptDialog, type DialogSpec } from "../ui/dialogs";
import { useProjects } from "../projects/projectsStore";
import { canvasStore } from "../state/canvasStore";
import { getStorage } from "../storage/storage";
import { registerNodeComponent, invalidateNodeTypesTable } from "../canvas/nodeComponents";
import { kernel } from "../commands/kernelWiring";
import { activateSurface } from "../shortcuts/router";
import { createCorePluginSwitch } from "./corePluginSwitch";
import { DocsView } from "../docs/DocsView";
// the unconverted slices register their Settings sections through the kernel service (Phase 7)
import "../docs/settingsSections";
import "../shortcuts/settingsSection";
// FP1-2: the Inspector — the core canvas-right panel + its sections (before the plugins, so it sits left of the Terminal)
import "../inspector/register";
import "../sidebar/register"; // FP1-4: the left dock's core panels (Navigator, Lines, Library) — before the plugins, like the Inspector
import "../canvas/dockSettings"; // FP1-5: Settings → Dock items (hide / reorder the bottom dock's declared buttons)
import "../canvas/navSettings"; // FP2-3: Settings → Canvas navigation (mouse / trackpad)
import "../shell/InterfaceSettings"; // 2026-09-20: Settings → Interface (the scale)

export const pluginHost: PluginHost = createPluginHost({
  bus: commandBus,
  hub: eventHub,
  // Phase 12: plugin runs carry the open project so run HISTORY scopes per
  // project — the kernel host may not read the projects store, so stamp here.
  runs: {
    ...runRegistry,
    createRun: (init) => runRegistry.createRun({ ...init, projectId: useProjects.getState().activeId ?? undefined }),
  },
  // FP1-6: the media plane plus the app's URL HOOK for plugin React code (ctx.media.useUrl), and the open project
  // the card media standard (media S10): the scheduler's picture / waveform hooks for plugin React code
  media: {
    url: (h) => mediaService.url(h),
    posterUrl: (h) => mediaService.posterUrl(h),
    meta: (h) => mediaService.meta(h),
    pool: () => mediaService.pool(),
    stats: () => mediaService.stats(),
    useUrl: useMediaUrl,
    usePicture: (key, o) => usePicture(key, { tier: o.tier ?? "thumb", owner: o.owner, priority: o.priority }),
    usePeaks: (h, o) => usePeaks(h, { owner: o.owner, durationSec: o.durationSec, allowInPageDecode: o.allowInPageDecode === true, priority: o.priority }),
  },
  // a plugin's per-node facts on the graph index (the cards read them per id, never the whole graph)
  nodeFacts: { register: registerNodeFacts },
  project: { current: () => useProjects.getState().activeId, subscribe: (cb) => useProjects.subscribe(cb) },
  settings: settingsService,
  kernel: { getRuns: (o) => kernel.getRuns(o), getSnapshot: () => kernel.getSnapshot() },
  log: (level, tag, text, detail, ctx) => term[level](tag, text, detail, ctx),
  toast: (msg, level) => useApp.getState().toast(level === "error" ? `⚠ ${msg}` : msg),
  dialogs: { open: (spec) => openDialog(spec as DialogSpec), prompt: promptDialog, confirm: (p) => confirmDialog(p as Parameters<typeof confirmDialog>[0]) }, // 2026-09-17: the app's popups
  blobs: {
    get: (key) => getStorage().getPoster(key),
    set: (key, blob) => getStorage().setPoster(key, blob),
    delete: (key) => getStorage().deletePoster(key),
  },
  // core plugins keep the prefixes their users' data already lives under
  legacyBlobPrefixes: { prompts: ["promptimg:"] },
  // the node status standard: a plugin run on a card captures the canvas open at its start
  openCanvasId: () => canvasStore.getState().id,
  nodeComponents: {
    register: (name, component) => {
      const off = registerNodeComponent(name, component);
      invalidateNodeTypesTable();
      return off;
    },
    invalidate: invalidateNodeTypesTable,
  },
  // the key router: a plugin surface opened by a gesture claims the keys (ctx.surfaces.activate — the Library preview)
  surfaces: { activate: activateSurface },
});

// the node status standard: "stalled" is derived at read time — the app refreshes it every 15 s, and only while
// the registry has an active run (an empty registry holds no timer)
armStaleTicker({ registry: runRegistry, hub: eventHub });

// gen.run hands a plugin node type with an executor to the host (J13) — the registry only knows this function
configureExecutorRunner((node, opts) => pluginHost.executeNode(node, opts));

/** Settings → Plugins can switch CORE plugins off too (FP1-1 smoke fix); the choice persists in `kernel.disabledCorePlugins`. */
export const corePluginSwitch = createCorePluginSwitch({ host: pluginHost, settings: settingsService });

// the unconverted core tabs — Brief (id docs) and Canvas, both project-scoped (the Library became a plugin in FP1-6).
// The canvas has no component here: the shell keeps it always-mounted-hidden (I9).
registerTab({ id: "docs", title: "Brief", order: 10, scope: "project", icon: "FileText", component: DocsView, pluginId: "core" });
registerTab({ id: "canvas", title: "Canvas", order: 20, scope: "project", icon: "Workflow", component: null, pluginId: "core" });
// FP1-6: the Library tab is the Library PLUGIN's contribution now (src/plugins/library — order 20 in its manifest)

/** Activate every registered plugin with a boot trace; never throws (the host contains each failure). */
export async function activatePlugins(): Promise<void> {
  const t0 = performance.now();
  // the user's switched-off core plugins flip to disabled BEFORE activation — they never run this session
  try {
    await corePluginSwitch.applyStored();
  } catch (e) {
    term.warn("boot", "could not apply the switched-off core plugins — every core plugin activates", e instanceof Error ? e.message : String(e));
  }
  await pluginHost.activateAll();
  const list = pluginHost.list();
  const failed = list.filter((p) => p.status === "failed");
  term.info("boot", `plugins ready in ${Math.round(performance.now() - t0)} ms — ${list.filter((p) => p.status === "active").length} active${failed.length ? `, ${failed.length} FAILED (${failed.map((p) => p.manifest.id).join(", ")})` : ""}`);
  // Phase 8 (K15): a stored theme owned by an INSTALLED plugin does not exist until that plugin
  // activates — the earlier theme step fell back to the default; re-apply now that it is registered.
  const stored = settingsService.get<string>("kernel", "theme") ?? "default";
  if (activeTheme() !== stored && getTheme(stored)) applyStoredTheme();
}

// ---- themes (Phase 7, P7.4): the kernel holds token maps; the DOM applier lives here
configureThemeApplier({
  apply(tokens, clear, css) {
    if (typeof document === "undefined") return;
    const st = document.documentElement.style;
    for (const k of clear) st.removeProperty(k);
    for (const [k, v] of Object.entries(tokens)) st.setProperty(k, v);
    let el = document.getElementById("bcv-theme-css") as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement("style");
      el.id = "bcv-theme-css";
      document.head.appendChild(el);
    }
    el.textContent = css;
  },
});
registerBuiltInThemes();

/** Apply the remembered theme (the kernel setting `theme`) — after the settings loaded, before the shell paints. */
export function applyStoredTheme(): void {
  const id = settingsService.get<string>("kernel", "theme") ?? "default";
  try {
    applyTheme(getTheme(id) ? id : "default");
  } catch (e) {
    term.warn("theme", `could not apply theme "${id}"`, e instanceof Error ? e.message : String(e));
  }
}
