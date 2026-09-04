/**
 * Edit / Adjust (all media, order 10): the tab strip over the `adjustTabs`
 * registry — Basic and HSL arrive with FP1-3 (the placeholders below say so);
 * Curves / Color wheel / Mask will be contributions later. Only registered
 * tabs render; the strip never hard-codes a tab.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { listAdjustTabs, subscribeInspectorSections } from "../../kernel/registry/inspectorSections";

const asComponent = (c: unknown): ComponentType<{ nodeId: string }> | null => (typeof c === "function" ? (c as ComponentType<{ nodeId: string }>) : null);

export function AdjustSection({ nodeId }: { nodeId: string }) {
  const tabs = useSyncExternalStore(subscribeInspectorSections, listAdjustTabs, listAdjustTabs);
  const chosen = useApp((s) => s.adjustTab);
  const active = tabs.find((t) => t.id === chosen) ?? tabs[0];
  if (tabs.length === 0) return <div className="lib-note">No adjustment tabs are registered.</div>;
  const Comp = asComponent(active.component);
  return (
    <div className="adjust-host">
      <div className="adjust-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === active.id} className={`panel-tab-btn${t.id === active.id ? " on" : ""}`} onClick={() => void run("inspector.setAdjustTab", { tab: t.id })}>
            {t.title}
          </button>
        ))}
      </div>
      {Comp ? <Comp nodeId={nodeId} /> : null}
    </div>
  );
}

/** FP1-3 ships the real Basic tab (temperature, tint, saturation, exposure, contrast, highlights, shadows…). */
export function BasicPlaceholder() {
  return <div className="lib-note">Color, lightness and effects sliders are coming in the next phase (FP1-3).</div>;
}

/** FP1-3 ships the real HSL tab (eight hue ranges, an eyedropper). */
export function HslPlaceholder() {
  return <div className="lib-note">Per-range hue, saturation and brightness are coming in the next phase (FP1-3).</div>;
}
