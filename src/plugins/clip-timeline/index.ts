/**
 * Activation of the clip-timeline plugin (2026-09-16): the `canvas-bottom`
 * panel (it renders nothing until one video card is selected) and three
 * commands — toggle, seek (the shared playhead → the Inspector's preview),
 * zoom. Every registration goes through ctx, so the host removes them all
 * on deactivate.
 */
import { z } from "zod";
import type { Activate } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import { usePlayhead } from "../../inspector/liveEdit";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { clipDuration } from "../../media/editSchema";
import { manifest } from "./manifest";
import { ClipTimelinePanel } from "./ClipTimelinePanel";
import { useClipTimeline } from "./store";
import { clampZoom, fitPxPerSec } from "./model";

/** the one selected video card, or null */
export function selectedVideo() {
  const sel = canvasStore.getState().nodes.filter((n) => n.selected);
  if (sel.length !== 1) return null;
  const n = sel[0];
  return mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) === "video" ? n : null;
}

export const activate: Activate = (ctx) => {
  ctx.panels.add({ id: "clip-timeline", slot: "canvas-bottom", component: ClipTimelinePanel });

  ctx.commands.register(
    {
      name: "toggle",
      title: "Clip timeline",
      description: "Show or collapse the timeline under the canvas (it appears for the one selected video card: captions, picture, waveform, the playhead, trim handles).",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / collapsed (false); omit to flip") }),
      result: z.object({ open: z.boolean() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ open }) => {
      const next = open ?? !useClipTimeline.getState().open;
      useClipTimeline.getState().setOpen(next);
      return { open: next };
    },
  );

  ctx.commands.register(
    {
      name: "seek",
      title: "Seek the clip",
      description: "Move the shared playhead of the selected video to a second — the Inspector's preview (when open) jumps there; the timeline's playhead and the lit word follow.",
      params: z.object({ sec: z.number().min(0).describe("seconds into the clip") }),
      result: z.object({ sec: z.number() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ sec }) => {
      const n = selectedVideo();
      if (!n) throw new KernelError("NOT_READY", "Select one video card first.", "");
      const dur = clipDuration(n.data as never) ?? Infinity;
      const at = Math.min(sec, dur);
      usePlayhead.getState().requestSeek(at);
      usePlayhead.getState().setT(at);
      return { sec: at };
    },
  );

  ctx.commands.register(
    {
      name: "zoom",
      title: "Zoom the clip timeline",
      description: "Set the timeline's zoom in pixels per second, multiply it by a factor, or fit the whole clip.",
      params: z.object({ pxPerSec: z.number().positive().optional(), factor: z.number().positive().optional(), fit: z.boolean().optional() }),
      result: z.object({ pxPerSec: z.number() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ pxPerSec, factor, fit }) => {
      const st = useClipTimeline.getState();
      const n = selectedVideo();
      const dur = n ? (clipDuration(n.data as never) ?? 0) : 0;
      const current = st.pxPerSec ?? fitPxPerSec(st.viewportPx, dur);
      if (fit || (pxPerSec === undefined && factor === undefined)) {
        st.setZoom(null);
        return { pxPerSec: fitPxPerSec(st.viewportPx, dur) };
      }
      const next = clampZoom(pxPerSec ?? current * (factor ?? 1));
      st.setZoom(next);
      return { pxPerSec: next };
    },
  );

  ctx.log.debug(`clip-timeline: the canvas-bottom panel, ${manifest.contributes.commands!.length} commands`);
};

export { manifest };
