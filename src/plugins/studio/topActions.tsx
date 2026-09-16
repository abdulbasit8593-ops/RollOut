/**
 * The Studio's two menus (2026-09-17, moved out of the retired top bar into
 * the timeline toolbar's tail as icons): EXPORT — the whole timeline (inside
 * In / Out when set) or the selected clips; video + audio, video only, audio
 * only (`studio.export`) — and LAYOUT — the dock presets and Reset
 * (`studio.setLayout`). Both open the app's context menu under the button.
 */
import type { MouseEvent } from "react";
import { ExportIcon } from "@phosphor-icons/react/dist/csr/Export";
import { LayoutIcon } from "@phosphor-icons/react/dist/csr/Layout";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { useTimeline } from "./timeline/store";
import { docDuration, type TimelineDoc } from "./timeline/model";
import { useStudioLayout } from "./layout/store";
import { LAYOUT_PRESETS } from "./layout/model";

function under(e: MouseEvent, width: number): { x: number; y: number } {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: Math.round(r.right - width), y: Math.round(r.bottom + 4) };
}

export function ExportButton({ active }: { active: TimelineDoc }) {
  const selection = useTimeline((s) => s.selection);
  const pick = (e: MouseEvent) => {
    const opts = (what: "timeline" | "selection") => [
      { label: "Video + audio", run: () => void run("studio.export", { what, include: "video+audio" }) },
      { label: "Video only", run: () => void run("studio.export", { what, include: "video" }) },
      { label: "Audio only (WAV)", run: () => void run("studio.export", { what, include: "audio" }) },
    ];
    useApp.getState().openCtxMenu({
      ...under(e, 240),
      items: [
        { label: `Export the timeline${active.inSec !== undefined && active.outSec !== undefined ? " (In → Out)" : ""}`, children: opts("timeline") },
        ...(selection.length > 0 ? [{ label: `Export the selection (${selection.length} clip${selection.length === 1 ? "" : "s"})`, children: opts("selection") }] : []),
      ],
    });
  };
  return (
    <button className="tl-tool studio-export-btn" title="Export — the whole timeline or the selected clips; video + audio, video only, or audio only" disabled={docDuration(active) === 0} onClick={pick}>
      <ExportIcon size={15} />
    </button>
  );
}

export function LayoutButton() {
  const presetId = useStudioLayout((s) => s.presetId);
  const pick = (e: MouseEvent) => {
    useApp.getState().openCtxMenu({
      ...under(e, 240),
      items: [
        ...LAYOUT_PRESETS.map((p) => ({ label: `${p.id === presetId ? "● " : ""}${p.name} — ${p.hint}`, run: () => void run("studio.setLayout", { preset: p.id }) })),
        { label: "Reset to the default layout", run: () => void run("studio.setLayout", { preset: "capcut" }) },
      ],
    });
  };
  return (
    <button className="tl-tool studio-layout-btn" title={`Layout${presetId ? ` · ${LAYOUT_PRESETS.find((p) => p.id === presetId)?.name ?? presetId}` : " · custom"} — pick a preset; drag a pane's grip onto another to swap, drag a divider to resize`} onClick={pick}>
      <LayoutIcon size={15} />
    </button>
  );
}
