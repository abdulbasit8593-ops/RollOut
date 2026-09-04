/**
 * Settings → Dock items (FP1-5): every node-type button the manifests declare
 * for the bottom dock, with a Show checkbox and up / down arrows. The layout
 * is ONE setting (`kernel.dockItems`, JSON { hidden, order }) written through
 * `settings.set` — a command, so an agent can lay the dock out too (I18).
 * Registered at module evaluation (imported by hostWiring), like the other
 * core settings sections.
 */
import { ArrowDown, ArrowUp } from "lucide-react";
import { registerSettingsSection, listSettingsSections } from "../kernel/registry/settingsSections";
import { run } from "../commands/ui";
import { resolveIcon } from "../sidebar/icons";
import { DOCK_ITEMS_KEY, readDockConfig, useAllDockItems, type DockConfig } from "./dockItems";

function write(next: DockConfig) {
  void run("settings.set", { pluginId: "kernel", key: DOCK_ITEMS_KEY, value: JSON.stringify(next) });
}

export function DockItemsSection() {
  const items = useAllDockItems();
  const cfg = readDockConfig();
  const order = items.map((i) => i.typeId); // the list as shown IS the order to persist
  const move = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    [next[idx], next[to]] = [next[to], next[idx]];
    write({ hidden: cfg.hidden, order: next });
  };
  const toggle = (typeId: string, show: boolean) => {
    const hidden = show ? cfg.hidden.filter((h) => h !== typeId) : [...new Set([...cfg.hidden, typeId])];
    write({ hidden, order });
  };
  if (items.length === 0) return <div className="set-help">No node type declares a dock button (switch a provider plugin on).</div>;
  return (
    <div className="dock-settings">
      <p className="set-help">The bottom dock's buttons come from the node types the app and its plugins declare. Hide the ones you never use, or reorder them; the Select and Hand tools always stay.</p>
      {items.map((item, idx) => {
        const Icon = resolveIcon(item.icon);
        return (
          <div className="dock-setting-row" key={item.typeId}>
            <label className="adjust-enable">
              <input type="checkbox" checked={!item.hidden} onChange={(e) => toggle(item.typeId, e.target.checked)} /> <Icon size={13} /> {item.label}
            </label>
            <span className="dock-setting-meta">
              {item.group} · {item.pluginId ?? "core"}
            </span>
            <span className="grow" />
            <button className="icon-btn" title="Move up" disabled={idx === 0} onClick={() => move(idx, -1)}>
              <ArrowUp size={12} />
            </button>
            <button className="icon-btn" title="Move down" disabled={idx === items.length - 1} onClick={() => move(idx, 1)}>
              <ArrowDown size={12} />
            </button>
          </div>
        );
      })}
      {(cfg.hidden.length > 0 || cfg.order.length > 0) && (
        <button className="chip-btn" onClick={() => write({ hidden: [], order: [] })}>
          Reset to the declared layout
        </button>
      )}
    </div>
  );
}

if (!listSettingsSections().some((s) => s.id === "dock-items")) {
  registerSettingsSection({ id: "dock-items", title: "Dock items", order: 35, component: DockItemsSection });
}
