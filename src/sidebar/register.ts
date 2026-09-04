/**
 * The left dock's core panels (FP1-4), registered at module evaluation
 * (imported by hostWiring BEFORE the plugins activate, like the Inspector):
 * Navigator (order 0 — the placeholder here is replaced by the real panel in
 * src/navigator/), Lines (order 10 — the Lines & B-Rolls navigator that WAS
 * the whole left rail, so nothing is lost), Library (order 20 — the canvas
 * Library embed, moved from the right rail). Every guard makes a second
 * evaluation (HMR) a no-op instead of a duplicate-id error.
 */
import { listSidebarPanels, registerSidebarPanel } from "../kernel/registry/ui";
import { LinesPanel } from "./LinesPanel";
import { LibraryPanel } from "./LibraryPanel";
import { NavigatorPanel } from "../navigator/NavigatorPanel";

const have = new Set(listSidebarPanels().map((p) => p.id));
const panel = (p: Parameters<typeof registerSidebarPanel>[0]) => {
  if (!have.has(p.id)) registerSidebarPanel(p);
};
panel({ id: "navigator", title: "Navigator", icon: "Layers", order: 0, component: NavigatorPanel, pluginId: "core" });
panel({ id: "lines", title: "Lines & B-Rolls", icon: "ListOrdered", order: 10, component: LinesPanel, pluginId: "core" });
panel({ id: "library", title: "Library", icon: "LibraryBig", order: 20, component: LibraryPanel, pluginId: "core" });
