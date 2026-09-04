/**
 * Edit / Adjust (all media, order 10): the section's header row — its bypass
 * checkbox (`adjust.setEnabled adjust`, the CapCut-style "keep the values,
 * apply nothing"), the tab strip over the `adjustTabs` registry, copy /
 * paste (`adjust.copy` / `adjust.paste`) and reset-all (`adjust.reset`) —
 * then the chosen tab. Basic and HSL are core tabs (FP1-3); Curves / Color
 * wheel / Mask will be contributions later. Only registered tabs render;
 * the strip never hard-codes a tab. Every control dispatches (I18).
 */
import { useEffect, useReducer, useSyncExternalStore, type ComponentType } from "react";
import { ClipboardPaste, Copy, RotateCcw } from "lucide-react";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { listAdjustTabs, subscribeInspectorSections } from "../../kernel/registry/inspectorSections";
import { isDefaultAdjust } from "../../media/grade/schema";
import { hasAdjustClipboard } from "../nodeEdits";
import { useLiveEdit } from "../liveEdit";
import { useGrade } from "../grade/useGrade";

const asComponent = (c: unknown): ComponentType<{ nodeId: string }> | null => (typeof c === "function" ? (c as ComponentType<{ nodeId: string }>) : null);

export function AdjustSection({ nodeId }: { nodeId: string }) {
  const tabs = useSyncExternalStore(subscribeInspectorSections, listAdjustTabs, listAdjustTabs);
  const chosen = useApp((s) => s.adjustTab);
  const grade = useGrade(nodeId);
  const [, bump] = useReducer((x: number) => x + 1, 0); // the clipboard is module state — re-read after a copy
  // a gesture abandoned mid-drag (the node deselected, the tab switched) must not leave the preview
  // on a grade the store never got — the same rule the Trim & speed section follows (review N2)
  useEffect(() => () => useLiveEdit.getState().clearLive(nodeId), [nodeId]);
  const active = tabs.find((t) => t.id === chosen) ?? tabs[0];
  if (tabs.length === 0) return <div className="lib-note">No adjustment tabs are registered.</div>;
  const Comp = asComponent(active.component);
  const pristine = isDefaultAdjust(grade); // exactly "nothing stored" — every value 0 with the default flags
  return (
    <div className="adjust-host">
      <div className="adjust-head">
        <label className="adjust-enable" title="Off keeps every value and applies none of them">
          <input type="checkbox" checked={grade.enabled} onChange={(e) => void run("adjust.setEnabled", { nodeId, section: "adjust", enabled: e.target.checked })} /> On
        </label>
        <div className="adjust-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={t.id === active.id} className={`panel-tab-btn${t.id === active.id ? " on" : ""}`} onClick={() => void run("inspector.setAdjustTab", { tab: t.id })}>
              {t.title}
            </button>
          ))}
        </div>
        <span className="grow" />
        <button className="icon-btn" title="Copy this grade" onClick={() => void run("adjust.copy", { nodeId }).then(() => bump())}>
          <Copy size={12} />
        </button>
        <button className="icon-btn" title="Paste the copied grade onto this node" disabled={!hasAdjustClipboard()} onClick={() => void run("adjust.paste", { nodeIds: [nodeId] })}>
          <ClipboardPaste size={12} />
        </button>
        <button className="icon-btn" title="Reset everything" disabled={pristine} onClick={() => void run("adjust.reset", { nodeId })}>
          <RotateCcw size={12} />
        </button>
      </div>
      {Comp ? <Comp nodeId={nodeId} /> : null}
    </div>
  );
}
