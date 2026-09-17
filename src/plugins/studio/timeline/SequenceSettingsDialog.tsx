/**
 * The sequence settings popup (2026-09-17): frame size (presets — vertical,
 * horizontal, square — or custom) and frame rate for a timeline; Save
 * commits ONE `studio.setTimelineProps`. Opened from the Properties pane's
 * Frame row (the ✎) through the app's dialog host.
 */
import { useState } from "react";
import { run } from "../../../commands/ui";
import { openDialog, useDialogs } from "../../../ui/dialogs";
import type { TimelineDoc } from "./model";

export const FRAME_PRESETS: { label: string; w: number; h: number }[] = [
  { label: "Vertical 9:16 · 1080×1920", w: 1080, h: 1920 },
  { label: "Vertical 9:16 · 720×1280", w: 720, h: 1280 },
  { label: "Horizontal 16:9 · 1920×1080", w: 1920, h: 1080 },
  { label: "Horizontal 16:9 · 1280×720", w: 1280, h: 720 },
  { label: "Square 1:1 · 1080×1080", w: 1080, h: 1080 },
  { label: "Portrait 4:5 · 1080×1350", w: 1080, h: 1350 },
  { label: "4K 16:9 · 3840×2160", w: 3840, h: 2160 },
];
export const FPS_OPTIONS = [24, 25, 30, 50, 60];

/** pure: the preset index matching a size, or -1 (custom) */
export const presetIndexOf = (w: number, h: number): number => FRAME_PRESETS.findIndex((p) => p.w === w && p.h === h);

function Form({ doc, draft }: { doc: TimelineDoc; draft: { w: number; h: number; fps: number } }) {
  const [w, setW] = useState(doc.width);
  const [h, setH] = useState(doc.height);
  const [fps, setFps] = useState(doc.fps);
  const preset = presetIndexOf(w, h);
  const set = (nw: number, nh: number) => {
    setW(nw);
    setH(nh);
    draft.w = nw;
    draft.h = nh;
  };
  return (
    <div className="dlg-form">
      <label className="dlg-field">
        <span>Frame size</span>
        <select
          className="dlg-select"
          value={preset}
          onChange={(e) => {
            const i = Number(e.target.value);
            if (i >= 0) set(FRAME_PRESETS[i].w, FRAME_PRESETS[i].h);
          }}
        >
          {FRAME_PRESETS.map((p, i) => (
            <option key={p.label} value={i}>
              {p.label}
            </option>
          ))}
          <option value={-1}>Custom…</option>
        </select>
      </label>
      <div className="dlg-row">
        <label className="dlg-field">
          <span>Width</span>
          <input className="dlg-input" type="number" min={16} max={8192} step={2} value={w} onChange={(e) => set(Math.max(16, Number(e.target.value) || 16), h)} onKeyDown={(e) => e.stopPropagation()} />
        </label>
        <label className="dlg-field">
          <span>Height</span>
          <input className="dlg-input" type="number" min={16} max={8192} step={2} value={h} onChange={(e) => set(w, Math.max(16, Number(e.target.value) || 16))} onKeyDown={(e) => e.stopPropagation()} />
        </label>
        <label className="dlg-field">
          <span>Frame rate</span>
          <select
            className="dlg-select"
            value={fps}
            onChange={(e) => {
              setFps(Number(e.target.value));
              draft.fps = Number(e.target.value);
            }}
          >
            {FPS_OPTIONS.map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="dlg-hint">Clips keep their own size — the frame is what the preview and the export are made of. Changing it never touches the clips.</div>
    </div>
  );
}

export function openSequenceSettings(doc: TimelineDoc): Promise<void> {
  const draft = { w: doc.width, h: doc.height, fps: doc.fps };
  return openDialog({
    title: "Sequence settings",
    subtitle: doc.name,
    width: 460,
    body: <Form doc={doc} draft={draft} />,
    actions: [
      { label: "Cancel" },
      {
        label: "Save",
        primary: true,
        run: async () => {
          if (draft.w === doc.width && draft.h === doc.height && draft.fps === doc.fps) return true;
          const r = await run("studio.setTimelineProps", { sequenceId: doc.id, patch: { width: draft.w, height: draft.h, fps: draft.fps } });
          if (!r.ok) return false;
          useDialogs.getState().close();
          return true;
        },
      },
    ],
  });
}
