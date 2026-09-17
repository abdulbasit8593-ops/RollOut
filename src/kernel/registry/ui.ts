/**
 * UI contribution registries (Phase 7, J3): tabs, overlays and panels. The
 * kernel stores React components as OPAQUE values — it never imports React;
 * the host app (TopBar, BrollCanvasApp) casts and renders. One version counter
 * + subscribe function serve `useSyncExternalStore`; `listTabs()` returns a
 * cached array until something changes, so React sees a stable reference.
 */
import { KernelError } from "../protocol/errors";

export interface TabContribution {
  id: string;
  title: string;
  order: number;
  scope: "global" | "project";
  icon?: string;
  /** render the icon alone (Settings today) */
  iconOnly?: boolean;
  component: unknown;
  pluginId: string;
}
export interface OverlayContribution {
  id: string;
  component: unknown;
  pluginId: string;
}
/** canvas-right = a flex sibling right of the canvas (the Inspector); shell-bottom = a drawer above the shell bar, on every tab (the Terminal, FP3-2);
 *  canvas-bottom = a strip under the canvas itself, Canvas tab only (the clip timeline, 2026-09-16) */
export type PanelSlot = "canvas-right" | "shell-bottom" | "canvas-bottom";
export interface PanelContribution {
  id: string;
  slot: PanelSlot;
  component: unknown;
  pluginId: string;
}
/** FP1-4: a panel of the LEFT dock — an icon in the strip, one open at a time (Navigator, Lines, Library; plugins add theirs) */
export interface SidebarPanelContribution {
  id: string;
  title: string;
  /** a lucide icon name the host resolves (src/sidebar/icons.ts); unknown names draw a box */
  icon?: string;
  order: number;
  component: unknown;
  pluginId: string;
}

/** 2026-09-17: a plugin's rows in a card's right-click menu — a function of the clicked card and the selection (never a type literal in FlowCanvas) */
export interface NodeMenuItem {
  label: string;
  /** a shortcut shown dimmed at the row's right edge */
  hint?: string;
  danger?: boolean;
  run?: () => void;
  children?: NodeMenuItem[];
}
export interface NodeMenuLike {
  id: string;
  type?: string;
  data: Record<string, unknown>;
}
export interface NodeMenuContribution {
  id: string;
  /** `clicked` = the card under the pointer, `nodes` = the selection it belongs to (or just the card); return [] for nothing */
  items(ctx: { clicked: NodeMenuLike; nodes: NodeMenuLike[] }): NodeMenuItem[];
  order: number;
  pluginId: string;
}

const KEBAB = /^[a-z][a-z0-9-]*$/;
const tabs = new Map<string, TabContribution>();
const overlays = new Map<string, OverlayContribution>();
const panels = new Map<string, PanelContribution>();
const sidebarPanels = new Map<string, SidebarPanelContribution>();
const nodeMenus = new Map<string, NodeMenuContribution>();
const listeners = new Set<() => void>();
let version = 0;
let tabsCache: TabContribution[] | null = null;
let overlaysCache: OverlayContribution[] | null = null;
let panelsCache: PanelContribution[] | null = null;
let sidebarCache: SidebarPanelContribution[] | null = null;
const panelsBySlot = new Map<string, PanelContribution[]>();

function bump(): void {
  version++;
  tabsCache = overlaysCache = panelsCache = sidebarCache = null;
  panelsBySlot.clear();
  for (const l of [...listeners]) {
    try {
      l();
    } catch (e) {
      console.warn("[ui registry] a subscriber threw", e);
    }
  }
}

function taken(kind: string, id: string, owner: string): KernelError {
  return new KernelError("BAD_MANIFEST", `A ${kind} with id "${id}" already exists (registered by "${owner}").`, "Pick another id; contribution ids are global.");
}

export function registerTab(t: { id: string; title: string; order?: number; scope?: "global" | "project"; icon?: string; iconOnly?: boolean; component: unknown; pluginId: string }): () => void {
  if (!KEBAB.test(t.id)) throw new KernelError("BAD_MANIFEST", `Tab id "${t.id}" is not kebab-case.`, "Use lowercase letters, digits and dashes, e.g. docs-hub.");
  const cur = tabs.get(t.id);
  if (cur) throw taken("tab", t.id, cur.pluginId);
  const rec: TabContribution = { id: t.id, title: t.title, order: t.order ?? 100, scope: t.scope ?? "global", icon: t.icon, iconOnly: t.iconOnly, component: t.component, pluginId: t.pluginId };
  tabs.set(t.id, rec);
  bump();
  return () => {
    if (tabs.get(t.id) === rec) {
      tabs.delete(t.id);
      bump();
    }
  };
}

/** Every tab, project-scoped first, then by order, then by title. */
export function listTabs(): TabContribution[] {
  if (!tabsCache) {
    tabsCache = [...tabs.values()].sort((a, b) => (a.scope === b.scope ? a.order - b.order || a.title.localeCompare(b.title) : a.scope === "project" ? -1 : 1));
  }
  return tabsCache;
}

export function getTab(id: string): TabContribution | undefined {
  return tabs.get(id);
}

export function registerOverlay(o: { id: string; component: unknown; pluginId: string }): () => void {
  const cur = overlays.get(o.id);
  if (cur) throw taken("overlay", o.id, cur.pluginId);
  const rec: OverlayContribution = { ...o };
  overlays.set(o.id, rec);
  bump();
  return () => {
    if (overlays.get(o.id) === rec) {
      overlays.delete(o.id);
      bump();
    }
  };
}

export function listOverlays(): OverlayContribution[] {
  if (!overlaysCache) overlaysCache = [...overlays.values()];
  return overlaysCache;
}

export function registerPanel(p: { id: string; slot: PanelSlot; component: unknown; pluginId: string }): () => void {
  const cur = panels.get(p.id);
  if (cur) throw taken("panel", p.id, cur.pluginId);
  const rec: PanelContribution = { ...p };
  panels.set(p.id, rec);
  bump();
  return () => {
    if (panels.get(p.id) === rec) {
      panels.delete(p.id);
      bump();
    }
  };
}

export function listPanels(slot?: PanelSlot): PanelContribution[] {
  if (!panelsCache) panelsCache = [...panels.values()];
  if (!slot) return panelsCache;
  let bySlot = panelsBySlot.get(slot);
  if (!bySlot) {
    bySlot = panelsCache.filter((p) => p.slot === slot);
    panelsBySlot.set(slot, bySlot); // a stable reference per slot (useSyncExternalStore-safe)
  }
  return bySlot;
}

/** FP1-4: a left-dock panel; kebab-case id, global; the disposer removes only its own entry. */
export function registerSidebarPanel(p: { id: string; title: string; icon?: string; order?: number; component: unknown; pluginId: string }): () => void {
  if (!KEBAB.test(p.id)) throw new KernelError("BAD_MANIFEST", `Sidebar panel id "${p.id}" is not kebab-case.`, "Use lowercase letters, digits and dashes, e.g. navigator.");
  const cur = sidebarPanels.get(p.id);
  if (cur) throw taken("sidebar panel", p.id, cur.pluginId);
  const rec: SidebarPanelContribution = { id: p.id, title: p.title, icon: p.icon, order: p.order ?? 100, component: p.component, pluginId: p.pluginId };
  sidebarPanels.set(p.id, rec);
  bump();
  return () => {
    if (sidebarPanels.get(p.id) === rec) {
      sidebarPanels.delete(p.id);
      bump();
    }
  };
}

/** Every left-dock panel by order, then title — a stable array until something changes. */
export function listSidebarPanels(): SidebarPanelContribution[] {
  if (!sidebarCache) sidebarCache = [...sidebarPanels.values()].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
  return sidebarCache;
}

export function getSidebarPanel(id: string): SidebarPanelContribution | undefined {
  return sidebarPanels.get(id);
}

/** For useSyncExternalStore: fires after any tab/overlay/panel change. */
export function registerNodeMenu(m: { id: string; items: NodeMenuContribution["items"]; order?: number; pluginId: string }): () => void {
  if (!KEBAB.test(m.id)) throw new KernelError("BAD_MANIFEST", `Node menu id "${m.id}" is not kebab-case.`, "Use lowercase letters, digits and dashes.");
  const cur = nodeMenus.get(m.id);
  if (cur) throw taken("node menu", m.id, cur.pluginId);
  nodeMenus.set(m.id, { id: m.id, items: m.items, order: m.order ?? 100, pluginId: m.pluginId });
  bump();
  return () => {
    if (nodeMenus.get(m.id)?.pluginId === m.pluginId) {
      nodeMenus.delete(m.id);
      bump();
    }
  };
}

/** every contributed row for a right-click on `clicked` within `nodes`, in contribution order (a throwing contribution adds nothing) */
export function nodeMenuItems(ctx: { clicked: NodeMenuLike; nodes: NodeMenuLike[] }): NodeMenuItem[] {
  const out: NodeMenuItem[] = [];
  for (const m of [...nodeMenus.values()].sort((a, b) => a.order - b.order)) {
    try {
      out.push(...m.items(ctx));
    } catch (e) {
      console.warn(`[ui registry] node menu "${m.id}" threw`, e);
    }
  }
  return out;
}

export function subscribeUi(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function uiVersion(): number {
  return version;
}

/** Tests only. */
export function resetUi(): void {
  tabs.clear();
  overlays.clear();
  panels.clear();
  sidebarPanels.clear();
  nodeMenus.clear();
  bump();
}
