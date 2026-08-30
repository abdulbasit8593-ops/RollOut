/**
 * The shell's plugin surfaces (Phase 7, J3): every non-canvas TAB from the
 * registry (mounted only while it is the visible view — the canvas alone is
 * always-mounted-hidden, I9), every OVERLAY once at shell level (modals,
 * pickers — this is what ends the PromptPicker double mount), and the PANELS
 * of a slot (the Terminal sits in `canvas-right`). Components are opaque
 * values in the kernel; here they become React components.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import { useApp } from "../state/appStore";
import { listOverlays, listPanels, listTabs, subscribeUi, type PanelSlot } from "../kernel/registry/ui";

const asComponent = (c: unknown): ComponentType | null => (typeof c === "function" ? (c as ComponentType) : null);

export function PluginTabs() {
  const view = useApp((s) => s.view);
  const tabs = useSyncExternalStore(subscribeUi, listTabs, listTabs);
  const tab = tabs.find((t) => t.id === view && t.id !== "canvas");
  const Comp = tab ? asComponent(tab.component) : null;
  return Comp ? <Comp /> : null;
}

export function PluginOverlays() {
  const overlays = useSyncExternalStore(subscribeUi, listOverlays, listOverlays);
  return (
    <>
      {overlays.map((o) => {
        const Comp = asComponent(o.component);
        return Comp ? <Comp key={o.id} /> : null;
      })}
    </>
  );
}

export function PluginPanels({ slot }: { slot: PanelSlot }) {
  const panels = useSyncExternalStore(subscribeUi, listPanels, listPanels).filter((p) => p.slot === slot);
  return (
    <>
      {panels.map((p) => {
        const Comp = asComponent(p.component);
        return Comp ? <Comp key={p.id} /> : null;
      })}
    </>
  );
}
