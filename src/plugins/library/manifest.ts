/**
 * The Library plugin (FP1-6, spec 3.6) — the media library: a global tab,
 * the left-dock panel (the canvas's quick-access Library since FP1-4), the
 * Inspector's Details / Library section for library-backed nodes, the
 * "Library hygiene" settings card, six commands, and its own IndexedDB
 * database (`broll-library`, the same name it always had). Converted from a
 * core slice with every behaviour kept (`tests/library.characterization.test.ts`).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "library",
  namespace: "library",
  name: "Library",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "library", title: "Library", order: 20, scope: "global", icon: "LibraryBig" }],
    sidebarPanels: [{ id: "library", title: "Library", icon: "LibraryBig", order: 20 }],
    inspectorSections: [{ id: "library-meta", tab: "details", title: "Library", order: 20 }],
    settingsSections: [{ id: "library-hygiene", title: "Library hygiene", order: 40 }],
    commands: ["library.addItemToCanvas", "library.assignItemFrame", "library.countUse", "library.describe", "library.describeQueue", "library.get", "library.list", "library.screenshotToCanvas", "library.search", "library.sendNodeToLibrary", "library.setItemEdit", "library.setItemMeta", "library.uses"],
    docs: { entry: "docs/index.md", title: "Library" },
  },
};
