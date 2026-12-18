/**
 * Activation of the Library plugin (FP1-6): the tab, the left-dock panel,
 * the Inspector's Details / Library section, the Library hygiene settings
 * card, the six commands, the key surfaces (the preview pane, the tab's
 * type-anywhere search) — every one through ctx, so the host removes them
 * all on deactivate — the store's lazy init, and the SEAM core reads the
 * Library through (`setLibraryAccess`): Documents builds canvases from
 * items and embeds the picker, the Inspector mirrors renames, the legacy
 * fullscreen viewer takes screenshots. Deactivate clears the seam.
 */
import type { Activate } from "../../kernel/plugins/context";
import { setLibraryAccess } from "../../state/libraryAccess";
import { manifest } from "./manifest";
import { registerLibraryCommands } from "./commands";
import { registerDescribeCommands } from "./describe";
import { configureLibrary, useLibrary } from "./libraryStore";
import { visibleLibraryItems, visibleLibraryRoots } from "./libraryCore";
import { LibraryView, takeScreenshot, typeIntoSearch } from "./LibraryView";
import { armLibraryKeys } from "./keys";
import { LibraryPanel } from "./LibraryPanel";
import { LibraryMetaSection } from "./InspectorLibraryMeta";
import { LibraryHygiene } from "./settingsSection";
import { useItemSrc } from "./useItemSrc";
import { itemHandle } from "./libraryFs";

export const activate: Activate = (ctx) => {
  configureLibrary(ctx);
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: LibraryView });
  const disarmKeys = armLibraryKeys(ctx.surfaces, tab.id, typeIntoSearch); // the key router: the preview pane's keys, the tab's type-anywhere search
  const panel = manifest.contributes.sidebarPanels![0];
  ctx.sidebar.registerPanel({ ...panel, component: LibraryPanel });
  const section = manifest.contributes.inspectorSections![0];
  ctx.inspector.registerSection({ ...section, appliesTo: { dataTypes: ["media", "audio"] }, component: LibraryMetaSection }); // 2026-09-17: sound files too
  const settings = manifest.contributes.settingsSections![0];
  ctx.settingsSections.add({ ...settings, component: LibraryHygiene });
  registerLibraryCommands(ctx);
  registerDescribeCommands(ctx);
  setLibraryAccess({ store: useLibrary, useItemSrc, EmbedView: LibraryView, takeScreenshot, itemHandle: (item) => itemHandle(item, useLibrary.getState().roots) });
  const offProject = ctx.project.onChange((projectId) => {
    const st = useLibrary.getState();
    const validRoots = new Set(visibleLibraryRoots(st.roots, projectId).map((r) => r.id));
    const validItems = new Set(visibleLibraryItems(st.items, st.roots, projectId).map((i) => i.id));
    const rootBad = st.filters.rootId !== null && !validRoots.has(st.filters.rootId);
    const selBad = st.selectedId !== null && !validItems.has(st.selectedId);
    const editBad = st.editingId !== null && !validItems.has(st.editingId);
    const hoverBad = st.hoveredId !== null && !validItems.has(st.hoveredId);
    if (rootBad || selBad || editBad || hoverBad) {
      useLibrary.setState({
        ...(rootBad ? { filters: { ...st.filters, rootId: null } } : {}),
        ...(selBad ? { selectedId: null } : {}),
        ...(editBad ? { editingId: null } : {}),
        ...(hoverBad ? { hoveredId: null } : {}),
      });
    }
  });
  void useLibrary.getState().init().catch((err: unknown) => ctx.log.error(`the library store failed to load — the tab retries on mount: ${err instanceof Error ? err.message : String(err)}`));
  ctx.log.debug("Library tab, dock panel, Inspector section, settings card and 13 commands registered");
  return () => {
    offProject();
    disarmKeys();
    setLibraryAccess(null);
    configureLibrary(null);
  };
};

export { manifest };
