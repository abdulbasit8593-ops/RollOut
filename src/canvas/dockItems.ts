/**
 * Dock items (FP1-5, spec 3.5): the bottom dock renders ONLY what node-type
 * manifests declare in `ui.dock` — the provider's generators, the kit's Note
 * and Import — grouped by `group`, sorted by `order`, then reshaped by the
 * user's layout (`kernel.dockItems`: hidden ids + a custom order, edited in
 * Settings → Dock items). Pure: `dockItemsFrom(manifests, config)` is the
 * whole rule; the hook below binds it to the registry and the settings.
 * A plugin switching off takes its buttons with it (the registry notifies).
 */
import { useSyncExternalStore } from "react";
import type { NodeTypeManifest } from "../kernel/protocol/manifests";
import { listNodeTypes, onNodeTypesChanged } from "../kernel/registry/nodeTypes";
import { settingsService } from "../kernel/services/settings";
import { on } from "../kernel/events/hub";

export const DOCK_ITEMS_KEY = "dockItems";

export interface DockItem {
  /** the node type id — the item's identity in the user's layout */
  typeId: string;
  icon: string;
  label: string;
  group: string;
  order: number;
  command: string;
  params: Record<string, unknown>;
  draggable: boolean;
  pluginId: string | undefined;
}

export interface DockConfig {
  hidden: string[];
  order: string[];
}

/** the stored JSON, tolerant of garbage (a hand-edited setting never breaks the dock) */
export function parseDockConfig(raw: unknown): DockConfig {
  if (typeof raw !== "string" || !raw.trim()) return { hidden: [], order: [] };
  try {
    const v = JSON.parse(raw) as { hidden?: unknown; order?: unknown };
    const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
    return { hidden: strs(v.hidden), order: strs(v.order) };
  } catch {
    return { hidden: [], order: [] };
  }
}

/** every declared item (hidden ones included, flagged) in the user's order — the Settings section's list */
export function allDockItems(manifests: readonly (NodeTypeManifest & { pluginId?: string })[], config: DockConfig): (DockItem & { hidden: boolean })[] {
  const items: (DockItem & { hidden: boolean })[] = [];
  for (const m of manifests) {
    const d = m.ui.dock;
    if (!d) continue;
    items.push({ typeId: m.id, icon: d.icon, label: d.label, group: d.group, order: d.order ?? 100, command: d.command, params: d.params ?? {}, draggable: d.draggable === true, pluginId: m.pluginId, hidden: config.hidden.includes(m.id) });
  }
  // declared order first (order, then label), then the user's order on top: listed ids in their order, unlisted after
  items.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  if (config.order.length) {
    const rank = new Map(config.order.map((id, i) => [id, i]));
    items.sort((a, b) => (rank.get(a.typeId) ?? Infinity) - (rank.get(b.typeId) ?? Infinity) || 0);
  }
  return items;
}

/** what the dock draws: the visible items, in groups (each group keeps the items' order) */
export function dockItemsFrom(manifests: readonly (NodeTypeManifest & { pluginId?: string })[], config: DockConfig): DockItem[][] {
  const visible = allDockItems(manifests, config).filter((i) => !i.hidden);
  const groups: DockItem[][] = [];
  const byGroup = new Map<string, DockItem[]>();
  for (const i of visible) {
    let g = byGroup.get(i.group);
    if (!g) {
      g = [];
      byGroup.set(i.group, g);
      groups.push(g);
    }
    g.push(i);
  }
  return groups;
}

export function readDockConfig(): DockConfig {
  try {
    return parseDockConfig(settingsService.get<string>("kernel", DOCK_ITEMS_KEY));
  } catch {
    return { hidden: [], order: [] };
  }
}

/* ------------------------------------------------------------------ the live binding */

let version = 0;
const listeners = new Set<() => void>();
let wired = false;
function wire(): void {
  if (wired) return;
  wired = true;
  const bump = () => {
    version++;
    for (const l of [...listeners]) l();
  };
  onNodeTypesChanged(bump);
  on("settings.changed", (e) => {
    if (isDockLayoutEvent(e.payload)) bump();
  });
}

/** true for the `settings.changed` payload the settings service emits when the dock layout setting changes (pinned by a test against the real service) */
export function isDockLayoutEvent(payload: unknown): boolean {
  const p = payload as { pluginId?: string; key?: string } | undefined;
  return p?.pluginId === "kernel" && p.key === DOCK_ITEMS_KEY;
}
function subscribe(cb: () => void): () => void {
  wire();
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
const snapshot = () => version;

/** the dock's groups, live: re-read when a node type registers / unregisters or the layout setting changes */
export function useDockGroups(): DockItem[][] {
  const v = useSyncExternalStore(subscribe, snapshot, snapshot);
  void v;
  return dockItemsFrom(listNodeTypes() as (NodeTypeManifest & { pluginId?: string })[], readDockConfig());
}

/** every item for the Settings section, live */
export function useAllDockItems(): (DockItem & { hidden: boolean })[] {
  const v = useSyncExternalStore(subscribe, snapshot, snapshot);
  void v;
  return allDockItems(listNodeTypes() as (NodeTypeManifest & { pluginId?: string })[], readDockConfig());
}
