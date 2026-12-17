/**
 * The timeline's commands (FP2-4) — every button, key and drag of the Studio
 * timeline is one of these, so an agent can cut a video the way a person
 * does: read the document (`studio.getTimeline`), place clips, split, trim,
 * delete left / right of the playhead, move, duplicate, copy / paste, group,
 * link, detach audio, keyframe, mark, and drive the transport (seek, play,
 * shuttle). Editing commands are ONE undo step each (`undo: "internal"` —
 * the timeline store snapshots); transport, selection and view commands are
 * `undo: "none"`. `sequenceId` defaults to the timeline open in the tab.
 * Registered through ctx.commands (namespace `studio`).
 */
import { z } from "zod";
import type { PluginContext } from "../../../kernel/plugins/context";
import { KernelError } from "../../../kernel/protocol/errors";
import { clipsFromPool, ensureLibraryEntries, getStudioCtx, useStudio } from "../store";
import {
  CropSchema,
  IMAGE_DEFAULT_SEC,
  KeyPropsSchema,
  MIN_CLIP_SEC,
  SPEED_MAX,
  SPEED_MIN,
  SettingsSchema,
  TextStyleSchema,
  TransformSchema,
  TransitionSchema,
  TimelineViewSchema,
  clipDuration,
  clipEnd,
  cutPoints,
  docDuration,
  findClip,
  frameStep,
  mainTrack,
  resolveAt,
  round,
  timelineView,
  type TimelineDoc,
} from "./model";
import * as ops from "./ops";
import { DEFAULT_PX_PER_SEC, MAX_PX_PER_SEC, MIN_PX_PER_SEC, applyEdit, clipUnderPlayhead, docOf, initTimelines, livePlayhead, pauseTransport, resolveDoc, seekTo, useTimeline, openSubComposition, closeSubComposition } from "./store";
import { captureFrame } from "./capture";
import { AdjustPatchSchema } from "../../../media/grade/schema";
import { allPropsOf, applicablePatch, mergePatches, usePropClipboard, type CopiedProp } from "./propClipboard";

const sequenceId = z.string().optional().describe("the timeline; the one open in the Studio tab when omitted");
const clipId = z.string().describe("a clip id (studio.getTimeline lists them)");

const optClipIds = z.array(z.string()).optional().describe("clip ids; the current selection when omitted");
const trackId = z.string().describe("a track id (studio.getTimeline lists them)");
const sec = z.number().min(0).describe("seconds on the timeline");
const KindSchema = z.enum(["video", "audio", "text"]);

const TimelineShape = TimelineViewSchema;
const Ids = z.object({ clipIds: z.array(z.string()) });

/** the ids a command acts on: given, else the selection; empty → BAD_PARAMS */
function targetIds(doc: TimelineDoc, given: string[] | undefined, what: string): string[] {
  const ids = given ?? useTimeline.getState().selection;
  if (ids.length === 0) throw new KernelError("BAD_PARAMS", `Nothing to ${what}: no clips named and none selected.`, "Pass clipIds, or select clips first (studio.select).");
  for (const id of ids) if (!findClip(doc, id)) throw new KernelError("NOT_FOUND", `No clip "${id}" in "${doc.name}".`, "studio.getTimeline lists the clip ids.");
  return ids;
}

function requireClip(doc: TimelineDoc, id: string) {
  const hit = findClip(doc, id);
  if (!hit) throw new KernelError("NOT_FOUND", `No clip "${id}" in "${doc.name}".`, "studio.getTimeline lists the clip ids.");
  return hit;
}

function requireTrack(doc: TimelineDoc, id: string) {
  const t = doc.tracks.find((x) => x.id === id);
  if (!t) throw new KernelError("NOT_FOUND", `No track "${id}" in "${doc.name}".`, "studio.getTimeline lists the track ids.");
  return t;
}

const playhead = () => livePlayhead(); // the committed playhead, or the live one while another clock plays the document (the canvas strip)

export function registerTimelineCommands(ctx: PluginContext): void {
  const edit = (id: string | undefined, op: (d: TimelineDoc) => TimelineDoc) => applyEdit(resolveDoc(id).id, op);
  const editing = { undo: "internal" as const, availableWhen: "projectOpen" as const, agentVisible: true };
  const viewing = { undo: "none" as const, availableWhen: "projectOpen" as const, agentVisible: true };

  /* ------------------------------------------------------------ read */

  ctx.commands.register(
    {
      name: "getTimeline",
      risk: "read",
      title: "Read a timeline",
      description: "The whole timeline: tracks (top to bottom), every clip with its id, start / end, source range, speed, volume, transform, keyframes; markers; settings (magnet, snapping, linkage, preview axis); In / Out. No file paths.",
      params: z.object({ sequenceId }),
      result: TimelineShape,
      ...viewing,
    },
    async ({ sequenceId: id }) => {
      await initTimelines();
      return timelineView(resolveDoc(id));
    },
  );

  ctx.commands.register(
    {
      name: "getTransport",
      risk: "read",
      title: "Read the transport",
      description: "Where the playhead is, whether it plays and how fast, what is selected, and which clips are under the playhead.",
      params: z.object({}),
      result: z.object({ sequenceId: z.string().nullable(), playheadSec: z.number(), playing: z.boolean(), rate: z.number(), selection: z.array(z.string()), underPlayhead: z.array(z.object({ clipId: z.string(), trackId: z.string(), sourceSec: z.number() })), tool: z.enum(["select", "split"]), pxPerSec: z.number() }),
      ...viewing,
    },
    async () => {
      await initTimelines();
      const s = useTimeline.getState();
      const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
      return {
        sequenceId: doc?.id ?? null,
        playheadSec: livePlayhead(),
        playing: s.transport.playing,
        rate: s.transport.rate,
        selection: s.selection,
        underPlayhead: doc ? resolveAt(doc, livePlayhead()).map((a) => ({ clipId: a.clip.id, trackId: a.track.id, sourceSec: round(a.sourceSec) })) : [],
        tool: s.view.tool,
        pxPerSec: s.view.pxPerSec,
      };
    },
  );

  ctx.commands.register(
    {
      name: "openSequence",
      risk: "change",
      title: "Open a sequence in the Studio",
      description: "Make a timeline the one the Studio tab shows and the other studio.* commands act on by default.",
      params: z.object({ sequenceId: z.string() }),
      ...viewing,
    },
    async ({ sequenceId: id }) => {
      await initTimelines();
      docOf(id);
      useStudio.getState().openSeq(id); // 2026-09-18: a closed canvas sequence's tab comes back
      useTimeline.getState().setActive(id);
    },
  );

  /* ------------------------------------------------------------ clips in */

  ctx.commands.register(
    {
      name: "addClips",
      risk: "change",
      title: "Add pool clips to the timeline",
      description: "Place READY media cards of the open canvas (the pool), Library items (library:<itemId> — any canvas's clip or a scanned folder's, library.list finds them) or canvas sequences (seq:<id>, a compound clip) on a track — the main track when none is named — at a time (the end of the track when omitted). On the main track the magnet keeps clips gapless.",
      params: z.object({ sequenceId, nodeIds: z.array(z.string()).min(1).describe("pool node ids, in order — or library:<itemId> for a Library item, or seq:<id> for a canvas sequence, which lands as a compound clip"), trackId: z.string().optional(), atSec: sec.optional() }),
      result: Ids,
      ...editing,
    },
    async ({ sequenceId: id, nodeIds, trackId: tid, atSec }) => {
      await initTimelines();
      await ensureLibraryEntries(nodeIds);
      const inputs = clipsFromPool(nodeIds);
      const out: string[] = [];
      edit(id, (d) => {
        const track = tid ? requireTrack(d, tid) : mainTrack(d)!;
        let next = d;
        let at = atSec;
        for (const input of inputs) {
          const r = ops.addClip(next, track.id, input, at);
          next = r.doc;
          out.push(r.clipId);
          const placed = findClip(next, r.clipId)!.clip;
          at = at === undefined ? undefined : round(clipEnd(placed));
        }
        return next;
      });
      return { clipIds: out };
    },
  );

  ctx.commands.register(
    {
      name: "addTextClip",
      risk: "change",
      title: "Add a text clip",
      description: "Put a title on a text track (created above the video when none exists) at a time (the playhead when omitted).",
      params: z.object({ sequenceId, text: TextStyleSchema.partial().optional().describe("content, size, colour, align, x / y, bold"), trackId: z.string().optional(), atSec: sec.optional(), durationSec: z.number().min(MIN_CLIP_SEC).max(600).optional() }),
      result: z.object({ clipId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, text, trackId: tid, atSec, durationSec }) => {
      await initTimelines();
      let clipIdOut = "";
      edit(id, (d) => {
        let next = d;
        let track = tid ? requireTrack(d, tid).id : "";
        if (!track) {
          const r = ops.ensureTrack(next, "text");
          next = r.doc;
          track = r.trackId;
        }
        const r = ops.addClip(next, track, { kind: "text", name: text?.content ?? "Text", text, outSec: durationSec }, atSec ?? playhead());
        clipIdOut = r.clipId;
        return r.doc;
      });
      return { clipId: clipIdOut };
    },
  );

  /* ------------------------------------------------------------ cutting */

  ctx.commands.register(
    {
      name: "splitClips",
      risk: "change",
      title: "Split at the playhead",
      description: "Cut clips in two at a time (the playhead when omitted): the named clips, else the selected ones, else every clip under that time on every track (Ctrl+B / Ctrl+Shift+B).",
      params: z.object({ sequenceId, atSec: sec.optional(), clipIds: optClipIds, all: z.boolean().optional().describe("true = every track (Ctrl+Shift+B), ignoring the selection") }),
      result: z.object({ splits: z.array(z.object({ headId: z.string(), tailId: z.string() })) }),
      ...editing,
    },
    async ({ sequenceId: id, atSec, clipIds: ids, all }) => {
      await initTimelines();
      let splits: { headId: string; tailId: string }[] = [];
      edit(id, (d) => {
        const at = atSec ?? playhead();
        const sel = useTimeline.getState().selection;
        const targets = all ? undefined : (ids ?? (sel.length ? sel : undefined));
        const r = ops.splitAt(d, at, targets);
        splits = r.splits;
        return r.doc;
      });
      if (splits.length === 0) throw new KernelError("BAD_PARAMS", "Nothing to split there.", "The time must fall strictly inside a clip.");
      return { splits };
    },
  );

  ctx.commands.register(
    {
      name: "deleteLeft",
      risk: "change",
      title: "Delete left of the playhead",
      description: "Remove the part of each clip that lies before a time (the playhead when omitted) — the named clips, else the selection, else every clip under that time (Q).",
      params: z.object({ sequenceId, atSec: sec.optional(), clipIds: optClipIds }),
      ...editing,
    },
    async ({ sequenceId: id, atSec, clipIds: ids }) => {
      await initTimelines();
      edit(id, (d) => ops.deleteSide(d, atSec ?? playhead(), "left", ids ?? (useTimeline.getState().selection.length ? useTimeline.getState().selection : undefined)));
    },
  );

  ctx.commands.register(
    {
      name: "deleteRight",
      risk: "change",
      title: "Delete right of the playhead",
      description: "Remove the part of each clip that lies after a time (the playhead when omitted) — the named clips, else the selection, else every clip under that time (W).",
      params: z.object({ sequenceId, atSec: sec.optional(), clipIds: optClipIds }),
      ...editing,
    },
    async ({ sequenceId: id, atSec, clipIds: ids }) => {
      await initTimelines();
      edit(id, (d) => ops.deleteSide(d, atSec ?? playhead(), "right", ids ?? (useTimeline.getState().selection.length ? useTimeline.getState().selection : undefined)));
    },
  );

  ctx.commands.register(
    {
      name: "removeClips",
      risk: "change",
      title: "Delete clips",
      description: "Remove clips (the named ones, else the selection). On the main track the magnet closes the gap; ripple = true closes it on other tracks too (Delete / Shift+Delete).",
      params: z.object({ sequenceId, clipIds: optClipIds, ripple: z.boolean().optional() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, ripple }) => {
      await initTimelines();
      edit(id, (d) => ops.removeClips(d, targetIds(d, ids, "delete"), { ripple }));
    },
  );

  ctx.commands.register(
    {
      name: "moveClipTo",
      risk: "change",
      title: "Move a clip",
      description: "Put a clip at a time, optionally on another track - or on a NEW track (`newTrack`: a video track at an index above the main track, an audio track below; what a drag above every lane does). Grouped clips (and, with linkage on, a clip and its detached audio) move together. On the main track the magnet reorders; elsewhere an overlap is refused.",
      params: z.object({ sequenceId, clipId, startSec: sec, trackId: z.string().optional(), newTrack: z.object({ kind: z.enum(["video", "audio"]), index: z.number().int().min(0).optional() }).optional().describe("make a track of this kind at this index and move the clip onto it") }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, startSec, trackId: tid, newTrack }) => {
      await initTimelines();
      edit(id, (d) => {
        requireClip(d, cid);
        if (newTrack) {
          const made = ops.addTrack(d, newTrack.kind, { index: newTrack.index });
          return ops.moveClip(made.doc, cid, { trackId: made.trackId, startSec });
        }
        if (tid) requireTrack(d, tid);
        return ops.moveClip(d, cid, { trackId: tid, startSec });
      });
    },
  );

  ctx.commands.register(
    {
      name: "trimClip",
      risk: "change",
      title: "Trim a clip",
      description: "Change a clip's source In / Out (seconds of the source file). Trimming In keeps the clip's end where it is; trimming Out keeps its start.",
      params: z.object({ sequenceId, clipId, inSec: z.number().min(0).optional(), outSec: z.number().min(0).optional() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, inSec, outSec }) => {
      await initTimelines();
      if (inSec === undefined && outSec === undefined) throw new KernelError("BAD_PARAMS", "Pass inSec, outSec or both.", "");
      edit(id, (d) => {
        requireClip(d, cid);
        return ops.trimClip(d, cid, { inSec, outSec });
      });
    },
  );

  ctx.commands.register(
    {
      name: "duplicateClips",
      risk: "change",
      title: "Duplicate clips",
      description: "Copy clips right after themselves (Ctrl+D).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: Ids,
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      let out: string[] = [];
      edit(id, (d) => {
        const r = ops.duplicateClips(d, targetIds(d, ids, "duplicate"));
        out = r.clipIds;
        return r.doc;
      });
      useTimeline.getState().setSelection(out);
      return { clipIds: out };
    },
  );

  ctx.commands.register(
    {
      name: "copyClips",
      risk: "change",
      title: "Copy clips",
      description: "Copy clips to the Studio clipboard (Ctrl+C); studio.pasteClips places them.",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ count: z.number() }),
      ...viewing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      const d = resolveDoc(id);
      const cb = ops.copyClips(d, targetIds(d, ids, "copy"));
      useTimeline.getState().setClipboard(cb);
      return { count: cb.length };
    },
  );

  ctx.commands.register(
    {
      name: "pasteClips",
      risk: "change",
      title: "Paste clips",
      description: "Place the copied clips at a time (the playhead when omitted), each on its original track when it still exists (Ctrl+V).",
      params: z.object({ sequenceId, atSec: sec.optional(), trackId: z.string().optional() }),
      result: Ids,
      ...editing,
    },
    async ({ sequenceId: id, atSec, trackId: tid }) => {
      await initTimelines();
      const cb = useTimeline.getState().clipboard;
      if (cb.length === 0) throw new KernelError("BAD_PARAMS", "The Studio clipboard is empty.", "studio.copyClips first.");
      let out: string[] = [];
      edit(id, (d) => {
        if (tid) requireTrack(d, tid);
        const r = ops.pasteClips(d, cb, { sec: atSec ?? playhead(), trackId: tid });
        out = r.clipIds;
        return r.doc;
      });
      useTimeline.getState().setSelection(out);
      return { clipIds: out };
    },
  );

  ctx.commands.register(
    {
      name: "setClip",
      risk: "change",
      title: "Set clip properties",
      description: `Change one clip: name, speed (${SPEED_MIN}–${SPEED_MAX}×), volume (0–2), muted, opacity (0–1), enabled (V — a disabled clip stays but neither plays nor exports), transform (position / scale / rotation / flips), crop (null clears), text (for text clips), transitionIn (a crossfade or fade from black; null clears). Only the fields given change.`,
      params: z.object({
        sequenceId,
        clipId,
        patch: z
          .object({
            name: z.string().trim().min(1),
            speed: z.number().min(SPEED_MIN).max(SPEED_MAX),
            volume: z.number().min(0).max(2),
            muted: z.boolean(),
            opacity: z.number().min(0).max(1),
            enabled: z.boolean(),
            transform: TransformSchema.partial(),
            crop: CropSchema.nullable(),
            text: TextStyleSchema.partial(),
            transitionIn: TransitionSchema.nullable(),
            adjust: AdjustPatchSchema.nullable().describe("a deep-partial colour grade (the canvas's AdjustSchema); null clears the clip's grade"),
          })
          .partial()
          .strict(),
      }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, patch }) => {
      await initTimelines();
      if (Object.keys(patch).length === 0) return;
      edit(id, (d) => {
        requireClip(d, cid);
        return ops.setClipProps(d, cid, patch);
      });
    },
  );

  // 2026-09-17: the same patch onto MANY clips at once (one undo step) — what a paste of copied properties does
  ctx.commands.register(
    {
      name: "setClips",
      risk: "change",
      title: "Set properties on several clips",
      description: "Apply one properties patch (speed, volume, muted, opacity, transform, transitionIn, adjust — studio.setClip's shape) to the given clips or the selection, in ONE undo step. A field a clip cannot take (a speed on an image, a picture property on audio) is skipped for that clip.",
      params: z.object({
        sequenceId,
        clipIds: optClipIds,
        patch: z
          .object({
            speed: z.number().min(SPEED_MIN).max(SPEED_MAX),
            volume: z.number().min(0).max(2),
            muted: z.boolean(),
            opacity: z.number().min(0).max(1),
            transform: TransformSchema.partial(),
            transitionIn: TransitionSchema.nullable(),
            adjust: AdjustPatchSchema.nullable(),
          })
          .partial()
          .strict(),
      }),
      result: z.object({ applied: z.number() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, patch }) => {
      await initTimelines();
      let applied = 0;
      edit(id, (d) => {
        let out = d;
        for (const cid of targetIds(d, ids, "set")) {
          const { clip } = requireClip(out, cid);
          const p = applicablePatch(clip, patch);
          if (Object.keys(p).length === 0) continue;
          out = ops.setClipProps(out, cid, p);
          applied++;
        }
        return out;
      });
      return { applied };
    },
  );

  ctx.commands.register(
    {
      name: "copyClipProps",
      risk: "change",
      title: "Copy clip properties",
      description: "Remember properties of a clip (the one selected when omitted) for studio.pasteClipProps: every property, or only the named ones (speed, volume, opacity, transform, transitionIn, adjust). Copies merge; session-only.",
      params: z.object({ sequenceId, clipId: z.string().optional(), props: z.array(z.enum(["speed", "volume", "opacity", "transform", "transitionIn", "adjust"])).optional().describe("omit = every property") }),
      result: z.object({ copied: z.array(z.string()) }),
      ...viewing,
    },
    async ({ sequenceId: id, clipId: cid, props }) => {
      await initTimelines();
      const d = resolveDoc(id);
      const target = cid ?? (useTimeline.getState().selection.length === 1 ? useTimeline.getState().selection[0] : undefined);
      if (!target) throw new KernelError("BAD_PARAMS", "Name the clip, or select exactly one.", "");
      const { clip } = requireClip(d, target);
      const wanted = new Set(props?.map((p) => ({ speed: "Speed", volume: "Volume", opacity: "Opacity", transform: "Transform", transitionIn: "Transition in", adjust: "Grade" })[p]));
      const items: CopiedProp[] = allPropsOf(clip).filter((i) => !props || wanted.has(i.label));
      usePropClipboard.getState().add(items);
      return { copied: items.map((i) => i.label) };
    },
  );

  ctx.commands.register(
    {
      name: "pasteClipProps",
      risk: "change",
      title: "Paste clip properties",
      description: "Apply the copied properties (studio.copyClipProps, or the right-click menus of the Properties pane) to the given clips or the selection — one undo step (studio.setClips underneath).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ applied: z.number(), props: z.array(z.string()) }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      const items = usePropClipboard.getState().items;
      if (items.length === 0) throw new KernelError("EMPTY_CLIPBOARD", "No clip property has been copied yet.", "Right-click a property in the Properties pane, or studio.copyClipProps.");
      const patch = mergePatches(items);
      let applied = 0;
      edit(id, (d) => {
        let out = d;
        for (const cid of targetIds(d, ids, "paste onto")) {
          const { clip } = requireClip(out, cid);
          const p = applicablePatch(clip, patch);
          if (Object.keys(p).length === 0) continue;
          out = ops.setClipProps(out, cid, p);
          applied++;
        }
        return out;
      });
      return { applied, props: items.map((i) => i.label) };
    },
  );

  /* ------------------------------------------------------------ tracks */

  ctx.commands.register(
    {
      name: "dropClips",
      risk: "change",
      title: "Drop pool clips on a new track",
      description: "What a Media drag onto the timeline does: a NEW track of the kind at the index (video above the main track, audio below), the clips placed on it from atSec one after another. As audio, a video's sound goes on (an audio clip of the same media).",
      params: z.object({ sequenceId, nodeIds: z.array(z.string()).min(1).describe("pool node ids, in order — or library:<itemId> for a Library item, or seq:<id> for a canvas sequence (a compound clip)"), kind: z.enum(["video", "audio"]), index: z.number().int().min(0).optional().describe("track index for the new track; omit = top for video, bottom for audio"), atSec: sec }),
      result: z.object({ trackId: z.string(), clipIds: z.array(z.string()) }),
      ...editing,
    },
    async ({ sequenceId: id, nodeIds, kind: askedKind, index, atSec }) => {
      await initTimelines();
      await ensureLibraryEntries(nodeIds);
      const inputs = clipsFromPool(nodeIds);
      const kind = inputs.length > 0 && inputs.every((i) => i.kind === "audio") ? "audio" : askedKind; // 2026-09-17: sound always lands on an audio track
      let out = { trackId: "", clipIds: [] as string[] };
      edit(id, (d) => {
        const r = ops.addTrackWithClips(d, kind, inputs, atSec, { index: kind === askedKind ? index : undefined });
        out = { trackId: r.trackId, clipIds: r.clipIds };
        return r.doc;
      });
      return out;
    },
  );

  ctx.commands.register(
    {
      name: "addTrack",
      risk: "change",
      title: "Add a track",
      description: "Add a video / text track above the main track, or an audio track below it — at the top / bottom, or at a track index (a video track only above the main track, an audio track only below).",
      params: z.object({ sequenceId, kind: KindSchema, name: z.string().trim().min(1).optional(), index: z.number().int().min(0).optional().describe("where in the track list (top to bottom) the new track goes; omit = top for video / text, bottom for audio") }),
      result: z.object({ trackId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, kind, name, index }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const r = ops.addTrack(d, kind, { name, index });
        out = r.trackId;
        return r.doc;
      });
      return { trackId: out };
    },
  );

  ctx.commands.register(
    {
      name: "removeTrack",
      risk: "change",
      title: "Remove a track",
      description: "Remove a track and every clip on it (the main track cannot go).",
      params: z.object({ sequenceId, trackId }),
      ...editing,
    },
    async ({ sequenceId: id, trackId: tid }) => {
      await initTimelines();
      edit(id, (d) => {
        requireTrack(d, tid);
        return ops.removeTrack(d, tid);
      });
    },
  );

  ctx.commands.register(
    {
      name: "setTrack",
      risk: "change",
      title: "Set track properties",
      description: "Rename a track, mute it (no sound), hide it (not in the preview), lock it (no edits).",
      params: z.object({ sequenceId, trackId, patch: z.object({ name: z.string().trim().min(1), muted: z.boolean(), hidden: z.boolean(), locked: z.boolean(), height: z.number().min(24).max(240).describe("the lane's height in px") }).partial().strict() }),
      ...editing,
    },
    async ({ sequenceId: id, trackId: tid, patch }) => {
      await initTimelines();
      edit(id, (d) => {
        requireTrack(d, tid);
        return ops.setTrackProps(d, tid, patch);
      });
    },
  );

  ctx.commands.register(
    {
      name: "moveTrack",
      risk: "change",
      title: "Reorder a track",
      description: "Move a track to an index (0 = top). Video / text tracks stay above the main track, audio tracks below.",
      params: z.object({ sequenceId, trackId, toIndex: z.number().int().min(0) }),
      ...editing,
    },
    async ({ sequenceId: id, trackId: tid, toIndex }) => {
      await initTimelines();
      edit(id, (d) => {
        requireTrack(d, tid);
        return ops.moveTrack(d, tid, toIndex);
      });
    },
  );

  /* ------------------------------------------------------------ markers, groups, links, audio */

  ctx.commands.register(
    {
      name: "addMarker",
      risk: "change",
      title: "Add a marker",
      description: "Put a marker on the ruler at a time (the playhead when omitted) — M; Alt+M picks the next colour.",
      params: z.object({ sequenceId, sec: sec.optional(), color: z.string().optional(), label: z.string().optional(), nextColor: z.boolean().optional().describe("pick the next colour of the cycle (Alt+M)") }),
      result: z.object({ markerId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, sec: at, color, label, nextColor }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const r = ops.addMarker(d, at ?? playhead(), { color: color ?? (nextColor ? undefined : d.markers.at(-1)?.color), label });
        out = r.markerId;
        return r.doc;
      });
      return { markerId: out };
    },
  );

  ctx.commands.register(
    {
      name: "setMarker",
      risk: "change",
      title: "Edit a marker",
      description: "Move, recolour or label a marker.",
      params: z.object({ sequenceId, markerId: z.string(), patch: z.object({ sec, color: z.string(), label: z.string() }).partial().strict() }),
      ...editing,
    },
    async ({ sequenceId: id, markerId, patch }) => {
      await initTimelines();
      edit(id, (d) => ops.setMarker(d, markerId, patch));
    },
  );

  ctx.commands.register(
    {
      name: "removeMarker",
      risk: "change",
      title: "Remove a marker",
      description: "Take a marker off the ruler.",
      params: z.object({ sequenceId, markerId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, markerId }) => {
      await initTimelines();
      edit(id, (d) => ops.removeMarker(d, markerId));
    },
  );

  ctx.commands.register(
    {
      name: "groupClips",
      risk: "change",
      title: "Group clips",
      description: "Make clips move together (Ctrl+G).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ groupId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const r = ops.groupClips(d, targetIds(d, ids, "group"));
        out = r.groupId;
        return r.doc;
      });
      return { groupId: out };
    },
  );

  ctx.commands.register(
    {
      name: "ungroupClips",
      risk: "change",
      title: "Ungroup clips",
      description: "Let grouped clips move on their own again (Ctrl+Shift+G).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      edit(id, (d) => ops.ungroupClips(d, targetIds(d, ids, "ungroup")));
    },
  );

  // 2026-09-16: CapCut's compound clips — one clip holding a nested timeline, and the way back
  ctx.commands.register(
    {
      name: "makeCompound",
      risk: "change",
      title: "Create a compound clip",
      description: "Turn the selected clips (or the given ones) into ONE compound clip holding them as a nested timeline: it sits on the topmost involved video track from the earliest start, spanning to the last end, and moves / trims / splits as one (Alt+G). studio.explodeCompound restores the clips.",
      params: z.object({ sequenceId, clipIds: optClipIds, name: z.string().optional().describe("the compound's name (default: Compound N)") }),
      result: z.object({ clipId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, name }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const r = ops.makeCompound(d, targetIds(d, ids, "compound"), name);
        out = r.clipId;
        return r.doc;
      });
      useTimeline.getState().setSelection([out]);
      return { clipId: out };
    },
  );

  ctx.commands.register(
    {
      name: "explodeCompound",
      risk: "change",
      title: "Ungroup a compound clip",
      description: "Put a compound clip's nested clips back on the timeline at its place — each on its original track when it still exists, else a new one (Alt+Shift+G). The compound's own trim and speed are not applied to them.",
      params: z.object({ sequenceId, clipId: z.string().optional().describe("the compound clip; the one selected clip when omitted") }),
      result: z.object({ clipIds: z.array(z.string()) }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid }) => {
      await initTimelines();
      const target = cid ?? (useTimeline.getState().selection.length === 1 ? useTimeline.getState().selection[0] : undefined);
      if (!target) throw new KernelError("BAD_PARAMS", "Name the compound clip, or select exactly one.", "");
      let out: string[] = [];
      edit(id, (doc) => {
        const r = ops.explodeCompound(doc, target);
        out = r.clipIds;
        return r.doc;
      });
      useTimeline.getState().setSelection(out);
      return { clipIds: out };
    },
  );

  // 2026-09-20: a compound clip opened in ISOLATION — its own tab, edited alone, written back into the clip; the way back
  ctx.commands.register(
    {
      name: "openCompound",
      risk: "change",
      title: "Open a compound clip",
      description: "Open a compound clip as its own composition: a tab of its own where the clips inside are edited in isolation (double-click a compound clip). Every edit inside is written back into the compound at once; a compound that was linked to a canvas sequence stops following it at the first edit inside (from then on the compound and the sequence are different things). studio.closeCompound returns to the timeline it sits on.",
      params: z.object({ sequenceId, clipId: z.string().optional().describe("the compound clip; the one selected clip when omitted") }),
      result: z.object({ id: z.string().describe("the opened composition's sequence id") }),
      ...viewing,
    },
    async ({ sequenceId: id, clipId: cid }) => {
      await initTimelines();
      const doc = resolveDoc(id);
      const target = cid ?? (useTimeline.getState().selection.length === 1 ? useTimeline.getState().selection[0] : undefined);
      if (!target) throw new KernelError("BAD_PARAMS", "Name the compound clip, or select exactly one.", "");
      const sub = openSubComposition(doc.id, target);
      useStudio.getState().openSeq(sub.id);
      return { id: sub.id };
    },
  );

  ctx.commands.register(
    {
      name: "closeCompound",
      risk: "change",
      title: "Back to the timeline",
      description: "Close an opened compound clip's composition and return to the timeline it sits on (its edits are in the compound already).",
      params: z.object({ sequenceId: z.string().optional().describe("the opened composition; the active one when omitted") }),
      result: z.object({ parentId: z.string().describe("the timeline the compound sits on") }),
      ...viewing,
    },
    async ({ sequenceId: id }) => {
      await initTimelines();
      const doc = resolveDoc(id);
      return { parentId: closeSubComposition(doc.id) };
    },
  );

  ctx.commands.register(
    {
      name: "linkClips",
      risk: "change",
      title: "Link clips",
      description: "Link a video clip and an audio clip so the linkage toggle moves them together (Ctrl+L).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ linkId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const r = ops.linkClips(d, targetIds(d, ids, "link"));
        out = r.linkId;
        return r.doc;
      });
      return { linkId: out };
    },
  );

  ctx.commands.register(
    {
      name: "unlinkClips",
      risk: "change",
      title: "Unlink clips",
      description: "Break the link between clips.",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      edit(id, (d) => ops.unlinkClips(d, targetIds(d, ids, "unlink")));
    },
  );

  ctx.commands.register(
    {
      name: "detachAudio",
      risk: "change",
      title: "Detach audio",
      description: "Split a video clip's sound onto an audio track as its own clip, linked to the video (Ctrl+Shift+S).",
      params: z.object({ sequenceId, clipId: z.string().optional().describe("the video clip; the single selected clip when omitted") }),
      result: z.object({ audioClipId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const target = cid ?? targetIds(d, undefined, "detach audio from")[0];
        requireClip(d, target);
        const r = ops.detachAudio(d, target);
        out = r.audioClipId;
        return r.doc;
      });
      return { audioClipId: out };
    },
  );

  /* ------------------------------------------------------------ keyframes */

  ctx.commands.register(
    {
      name: "addKeyframe",
      risk: "change",
      title: "Add a keyframe",
      description: "Store property values (opacity, position x / y, scale, rotation, volume) at a moment inside a clip — seconds from the clip's start; the playhead's position in the clip when omitted. Values between keyframes are interpolated.",
      params: z.object({ sequenceId, clipId, atSec: z.number().min(0).optional().describe("seconds into the clip"), props: KeyPropsSchema }),
      result: z.object({ keyframeId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, atSec, props }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const { clip } = requireClip(d, cid);
        const at = atSec ?? Math.max(0, Math.min(clipDuration(clip), playhead() - clip.startSec));
        const r = ops.addKeyframe(d, cid, at, props);
        out = r.keyframeId;
        return r.doc;
      });
      return { keyframeId: out };
    },
  );

  ctx.commands.register(
    {
      name: "setKeyframe",
      risk: "change",
      title: "Edit a keyframe",
      description: "Move a keyframe or change its values.",
      params: z.object({ sequenceId, clipId, keyframeId: z.string(), patch: z.object({ atSec: z.number().min(0), props: KeyPropsSchema }).partial().strict() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, keyframeId, patch }) => {
      await initTimelines();
      edit(id, (d) => {
        requireClip(d, cid);
        return ops.setKeyframe(d, cid, keyframeId, patch);
      });
    },
  );

  ctx.commands.register(
    {
      name: "removeKeyframe",
      risk: "change",
      title: "Remove a keyframe",
      description: "Delete one keyframe of a clip.",
      params: z.object({ sequenceId, clipId, keyframeId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, keyframeId }) => {
      await initTimelines();
      edit(id, (d) => {
        requireClip(d, cid);
        return ops.removeKeyframe(d, cid, keyframeId);
      });
    },
  );

  /* ------------------------------------------------------------ freeze frame, settings */

  ctx.commands.register(
    {
      name: "freezeFrame",
      risk: "change",
      title: "Freeze frame",
      description: `Split a video clip at a time (the playhead when omitted) and insert a still of that frame between the halves (${IMAGE_DEFAULT_SEC} s by default). The frame is captured from the clip's decoder.`,
      params: z.object({ sequenceId, clipId: z.string().optional().describe("the video clip; the clip under the playhead on the main track when omitted"), atSec: sec.optional(), durationSec: z.number().min(MIN_CLIP_SEC).max(60).optional() }),
      result: z.object({ imageClipId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid, atSec, durationSec }) => {
      await initTimelines();
      const d = resolveDoc(id);
      const at = atSec ?? playhead();
      const target = cid ?? clipUnderPlayhead(d, at);
      if (!target) throw new KernelError("NOT_FOUND", "No clip under the playhead.", "Pass clipId, or move the playhead onto a clip.");
      const { clip } = requireClip(d, target);
      if (clip.kind !== "video" || !clip.handle) throw new KernelError("BAD_PARAMS", "Only a video clip can be frozen.", "");
      const local = at - clip.startSec;
      if (local < 0 || local > clipDuration(clip)) throw new KernelError("BAD_PARAMS", "The time must fall inside the clip.", `${clip.name} runs ${clip.startSec}–${round(clipEnd(clip))} s.`);
      const c = getStudioCtx();
      if (!c) throw new KernelError("NOT_AVAILABLE", "Studio is not active.", "");
      const url = await c.media.url(clip.handle);
      if (!url) throw new KernelError("NOT_FOUND", `The bytes of "${clip.name}" are gone.`, "");
      const blob = await captureFrame(url, clip.inSec + local * clip.speed, { width: d.width, height: d.height });
      const key = `studio:freeze:${clip.id}:${Math.round(at * 1000)}`;
      await c.storageBlobs("studio:").set(key, blob);
      let out = "";
      edit(id, (doc) => {
        const r = ops.freezeFrame(doc, target, at, { handle: { src: "blob", key }, posterKey: key, durationSec });
        out = r.imageClipId;
        return r.doc;
      });
      return { imageClipId: out };
    },
  );

  ctx.commands.register(
    {
      name: "setSettings",
      risk: "change",
      title: "Timeline toggles",
      description: "magnet (the main track closes gaps — P), snapping (edges snap — N), linkage (a video and its detached audio move together — ~), previewAxis (hovering the timeline previews that frame — S).",
      params: z.object({ sequenceId, patch: SettingsSchema }),
      ...editing,
    },
    async ({ sequenceId: id, patch }) => {
      await initTimelines();
      edit(id, (d) => ops.setSettings(d, patch));
    },
  );

  ctx.commands.register(
    {
      name: "setInOut",
      risk: "change",
      title: "Set In / Out",
      description: "The playback range on the ruler (I / O set them at the playhead; null clears).",
      params: z.object({ sequenceId, inSec: z.number().min(0).nullable().optional(), outSec: z.number().min(0).nullable().optional() }),
      ...editing,
    },
    async ({ sequenceId: id, inSec, outSec }) => {
      await initTimelines();
      edit(id, (d) => ops.setInOut(d, { inSec, outSec }));
    },
  );

  ctx.commands.register(
    {
      name: "setTimelineProps",
      risk: "change",
      title: "Timeline settings",
      description: "Rename the timeline or change its frame rate and frame size (the preview's canvas).",
      params: z.object({ sequenceId, patch: z.object({ name: z.string().trim().min(1), fps: z.number().min(1).max(120), width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192) }).partial().strict() }),
      ...editing,
    },
    async ({ sequenceId: id, patch }) => {
      await initTimelines();
      edit(id, (d) => ops.setDocProps(d, patch));
    },
  );

  /* ------------------------------------------------------------ transport */

  ctx.commands.register(
    {
      name: "seek",
      risk: "change",
      title: "Move the playhead",
      description: "To a time; by frames (±, Shift = 10); or to the start, the end, the previous / next cut point (↑ / ↓), the previous / next marker (Alt+Shift+M / Shift+M).",
      params: z.object({ sec: sec.optional(), deltaFrames: z.number().int().optional(), to: z.enum(["start", "end", "prevCut", "nextCut", "prevMarker", "nextMarker", "in", "out"]).optional() }),
      result: z.object({ playheadSec: z.number() }),
      ...viewing,
    },
    async ({ sec: at, deltaFrames, to }) => {
      await initTimelines();
      const s = useTimeline.getState();
      const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
      const cur = livePlayhead();
      let next = cur;
      if (at !== undefined) next = at;
      else if (deltaFrames !== undefined) next = cur + deltaFrames * frameStep(doc ?? { fps: 30 });
      else if (to && doc) {
        const pts = to === "prevMarker" || to === "nextMarker" ? doc.markers.map((m) => m.sec).sort((a, b) => a - b) : cutPoints(doc, { markers: false });
        const eps = 1e-6;
        if (to === "start") next = 0;
        else if (to === "end") next = docDuration(doc);
        else if (to === "in") next = doc.inSec ?? 0;
        else if (to === "out") next = doc.outSec ?? docDuration(doc);
        else if (to === "prevCut" || to === "prevMarker") next = [...pts].reverse().find((p) => p < cur - eps) ?? (to === "prevCut" ? 0 : cur);
        else next = pts.find((p) => p > cur + eps) ?? (to === "nextCut" ? docDuration(doc) : cur);
      }
      return { playheadSec: seekTo(next) }; // the committed playhead the seek wrote (a playing transport's clock follows it at once)
    },
  );

  ctx.commands.register(
    {
      name: "playPreview",
      risk: "change",
      title: "Play",
      description: "Start playback from the playhead at a rate (1 = normal; the In point when fromIn).",
      params: z.object({ rate: z.number().min(-8).max(8).optional(), fromIn: z.boolean().optional().describe("start from the In point (Shift+Enter)"), loop: z.boolean().optional() }),
      ...viewing,
    },
    async ({ rate, fromIn, loop }) => {
      await initTimelines();
      const s = useTimeline.getState();
      const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
      if (!doc) throw new KernelError("NOT_FOUND", "No sequence is open in the Studio.", "studio.openSequence first.");
      const r = rate ?? 1;
      if (r === 0) throw new KernelError("BAD_PARAMS", "rate 0 is a pause — use studio.pausePreview.", "");
      const cur = livePlayhead(); // already playing: from where the clock is, never the last commit
      const at = fromIn ? (doc.inSec ?? 0) : cur >= docDuration(doc) && r > 0 ? 0 : cur;
      const wasPlaying = s.transport.playing;
      s.setTransport({ playing: true, rate: r, playheadSec: at, ...(loop !== undefined ? { loop } : {}) });
      if (wasPlaying) seekTo(at); // Shift+Enter mid-play to an In point equal to the last commit: the store saw no change, the clock still moves
    },
  );

  ctx.commands.register(
    {
      name: "pausePreview",
      risk: "change",
      title: "Pause",
      description: "Stop playback where it is (K).",
      params: z.object({}),
      ...viewing,
    },
    async () => pauseTransport(), // the clock's time becomes the committed playhead (S9)
  );

  ctx.commands.register(
    {
      name: "togglePlay",
      risk: "change",
      title: "Play / pause",
      description: "Space: pause when playing, play at normal speed otherwise.",
      params: z.object({}),
      result: z.object({ playing: z.boolean() }),
      ...viewing,
    },
    async () => {
      const s = useTimeline.getState();
      if (s.transport.playing) {
        pauseTransport();
        return { playing: false };
      }
      const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
      if (!doc) throw new KernelError("NOT_FOUND", "No sequence is open in the Studio.", "studio.openSequence first.");
      const cur = livePlayhead();
      const at = cur >= docDuration(doc) ? 0 : cur;
      s.setTransport({ playing: true, rate: 1, playheadSec: at });
      return { playing: true };
    },
  );

  ctx.commands.register(
    {
      name: "shuttle",
      risk: "change",
      title: "Shuttle",
      description: "J / K / L: back doubles the backward rate each press (−1, −2, −4…), stop pauses, fwd doubles the forward rate (1, 2, 4…).",
      params: z.object({ dir: z.enum(["back", "stop", "fwd"]) }),
      result: z.object({ rate: z.number() }),
      ...viewing,
    },
    async ({ dir }) => {
      const s = useTimeline.getState();
      if (dir === "stop") {
        pauseTransport();
        return { rate: 0 };
      }
      const cur = s.transport.playing ? s.transport.rate : 0;
      const sign = dir === "fwd" ? 1 : -1;
      const next = Math.sign(cur) === sign ? Math.max(-8, Math.min(8, cur * 2)) : sign;
      s.setTransport({ playing: true, rate: next });
      return { rate: next };
    },
  );

  /* ------------------------------------------------------------ selection, tool, view */

  ctx.commands.register(
    {
      name: "select",
      risk: "change",
      title: "Select clips",
      description: "set = exactly these clips; add / toggle change the selection; an empty list with set clears it.",
      params: z.object({ sequenceId, clipIds: z.array(z.string()), mode: z.enum(["set", "add", "toggle"]).optional() }),
      result: z.object({ selection: z.array(z.string()) }),
      ...viewing,
    },
    async ({ sequenceId: id, clipIds: ids, mode }) => {
      await initTimelines();
      const d = resolveDoc(id);
      for (const cid of ids) requireClip(d, cid);
      const s = useTimeline.getState();
      let next: string[];
      if (mode === "add") next = [...new Set([...s.selection, ...ids])];
      else if (mode === "toggle") next = ids.reduce((acc, cid) => (acc.includes(cid) ? acc.filter((x) => x !== cid) : [...acc, cid]), s.selection);
      else next = ids;
      s.setSelection(next);
      return { selection: next };
    },
  );

  ctx.commands.register(
    {
      name: "selectAll",
      risk: "change",
      title: "Select every clip",
      description: "Ctrl+A on the timeline.",
      params: z.object({ sequenceId }),
      result: z.object({ selection: z.array(z.string()) }),
      ...viewing,
    },
    async ({ sequenceId: id }) => {
      await initTimelines();
      const d = resolveDoc(id);
      const all = d.tracks.flatMap((t) => t.clips.map((c) => c.id));
      useTimeline.getState().setSelection(all);
      return { selection: all };
    },
  );

  ctx.commands.register(
    {
      name: "selectSide",
      risk: "change",
      title: "Select left / right of the playhead",
      description: "[ selects every clip that starts before the playhead, ] every clip that ends after it.",
      params: z.object({ sequenceId, side: z.enum(["left", "right"]), atSec: sec.optional() }),
      result: z.object({ selection: z.array(z.string()) }),
      ...viewing,
    },
    async ({ sequenceId: id, side, atSec }) => {
      await initTimelines();
      const d = resolveDoc(id);
      const at = atSec ?? playhead();
      const sel = d.tracks.flatMap((t) => t.clips.filter((c) => (side === "left" ? c.startSec < at : clipEnd(c) > at)).map((c) => c.id));
      useTimeline.getState().setSelection(sel);
      return { selection: sel };
    },
  );

  ctx.commands.register(
    {
      name: "deselect",
      risk: "change",
      title: "Clear the selection",
      description: "Alt+X / Esc on the timeline.",
      params: z.object({}),
      ...viewing,
    },
    async () => useTimeline.getState().setSelection([]),
  );

  ctx.commands.register(
    {
      name: "setTool",
      risk: "change",
      title: "Timeline tool",
      description: "select (A): click selects, drag moves; split (B): a click on a clip cuts it there.",
      params: z.object({ tool: z.enum(["select", "split"]) }),
      ...viewing,
    },
    async ({ tool }) => useTimeline.getState().setView({ tool }),
  );

  ctx.commands.register(
    {
      name: "zoom",
      risk: "change",
      title: "Zoom the timeline",
      description: "pxPerSec sets the scale; factor multiplies it (Ctrl+= / Ctrl+−); fit shows the whole timeline in the given width (Shift+Z).",
      params: z.object({ pxPerSec: z.number().min(MIN_PX_PER_SEC).max(MAX_PX_PER_SEC).optional(), factor: z.number().min(0.1).max(10).optional(), fit: z.number().min(50).optional().describe("the viewport width in px to fit into") }),
      result: z.object({ pxPerSec: z.number() }),
      ...viewing,
    },
    async ({ pxPerSec, factor, fit }) => {
      const s = useTimeline.getState();
      let next = s.view.pxPerSec;
      if (pxPerSec !== undefined) next = pxPerSec;
      else if (factor !== undefined) next = s.view.pxPerSec * factor;
      else if (fit !== undefined) {
        const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
        const dur = doc ? docDuration(doc) : 0;
        next = dur > 0 ? (fit - 24) / dur : DEFAULT_PX_PER_SEC;
      }
      next = Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, next));
      s.setView({ pxPerSec: next, ...(fit !== undefined ? { scrollSec: 0 } : {}) });
      return { pxPerSec: next };
    },
  );

  ctx.commands.register(
    {
      name: "zoomFit",
      risk: "change",
      title: "Fit the timeline",
      description: "Show the whole timeline in the Studio tab's timeline area (Shift+Z).",
      params: z.object({}),
      result: z.object({ pxPerSec: z.number() }),
      ...viewing,
    },
    async () => {
      const s = useTimeline.getState();
      const doc = s.activeId ? s.docs.find((d) => d.id === s.activeId) : undefined;
      const dur = doc ? docDuration(doc) : 0;
      const width = s.view.viewportPx || 900;
      const next = Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, dur > 0 ? (width - 24) / dur : DEFAULT_PX_PER_SEC));
      s.setView({ pxPerSec: next, scrollSec: 0 });
      return { pxPerSec: next };
    },
  );

  /* ------------------------------------------------------------ the keyboard's small helpers (each a real command an agent may use too) */

  ctx.commands.register(
    {
      name: "cutClips",
      risk: "change",
      title: "Cut clips",
      description: "Copy the clips to the Studio clipboard and remove them (Ctrl+X).",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ count: z.number() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      let count = 0;
      edit(id, (d) => {
        const targets = targetIds(d, ids, "cut");
        const cb = ops.copyClips(d, targets);
        useTimeline.getState().setClipboard(cb);
        count = cb.length;
        return ops.removeClips(d, targets);
      });
      return { count };
    },
  );

  ctx.commands.register(
    {
      name: "setClipsEnabled",
      risk: "change",
      title: "Activate / deactivate clips",
      description: "A deactivated clip stays on the timeline but neither plays nor exports (V toggles the selection).",
      params: z.object({ sequenceId, clipIds: optClipIds, enabled: z.boolean() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, enabled }) => {
      await initTimelines();
      edit(id, (d) => targetIds(d, ids, "toggle").reduce((doc, cid) => ops.setClipProps(doc, cid, { enabled }), d));
    },
  );

  ctx.commands.register(
    {
      name: "toggleMute",
      risk: "change",
      title: "Mute / unmute clips",
      description: "Flip the sound of the clips (Ctrl+M): all muted when any plays, else all unmuted.",
      params: z.object({ sequenceId, clipIds: optClipIds }),
      result: z.object({ muted: z.boolean() }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids }) => {
      await initTimelines();
      let muted = false;
      edit(id, (d) => {
        const targets = targetIds(d, ids, "mute");
        muted = targets.some((cid) => !findClip(d, cid)!.clip.muted);
        return targets.reduce((doc, cid) => ops.setClipProps(doc, cid, { muted }), d);
      });
      return { muted };
    },
  );

  ctx.commands.register(
    {
      name: "rotateClips",
      risk: "change",
      title: "Rotate clips",
      description: "Add degrees to the clips' rotation (R = 90°).",
      params: z.object({ sequenceId, clipIds: optClipIds, degrees: z.number().min(-360).max(360) }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, degrees }) => {
      await initTimelines();
      edit(id, (d) => targetIds(d, ids, "rotate").reduce((doc, cid) => ops.setClipProps(doc, cid, { transform: { rotation: (((findClip(doc, cid)!.clip.transform.rotation + degrees) % 360) + 360) % 360 } }), d));
    },
  );

  ctx.commands.register(
    {
      name: "flipClips",
      risk: "change",
      title: "Flip clips",
      description: "Mirror the clips horizontally (Ctrl+Shift+F) or vertically.",
      params: z.object({ sequenceId, clipIds: optClipIds, axis: z.enum(["h", "v"]) }),
      ...editing,
    },
    async ({ sequenceId: id, clipIds: ids, axis }) => {
      await initTimelines();
      edit(id, (d) =>
        targetIds(d, ids, "flip").reduce((doc, cid) => {
          const t = findClip(doc, cid)!.clip.transform;
          return ops.setClipProps(doc, cid, { transform: axis === "h" ? { flipH: !t.flipH } : { flipV: !t.flipV } });
        }, d),
      );
    },
  );

  ctx.commands.register(
    {
      name: "keyframeHere",
      risk: "change",
      title: "Keyframe at the playhead",
      description: "Store the selected clip's current opacity, position, scale, rotation and volume as a keyframe at the playhead (Alt+K).",
      params: z.object({ sequenceId, clipId: z.string().optional().describe("the single selected clip when omitted") }),
      result: z.object({ keyframeId: z.string() }),
      ...editing,
    },
    async ({ sequenceId: id, clipId: cid }) => {
      await initTimelines();
      let out = "";
      edit(id, (d) => {
        const target = cid ?? targetIds(d, undefined, "keyframe")[0];
        const { clip } = requireClip(d, target);
        const at = Math.max(0, Math.min(clipDuration(clip), playhead() - clip.startSec));
        const r = ops.addKeyframe(d, target, at, { opacity: clip.opacity, x: clip.transform.x, y: clip.transform.y, scale: clip.transform.scale, rotation: clip.transform.rotation, volume: clip.volume });
        out = r.keyframeId;
        return r.doc;
      });
      return { keyframeId: out };
    },
  );

  ctx.commands.register(
    {
      name: "setInOutAtPlayhead",
      risk: "change",
      title: "In / Out at the playhead",
      description: "Set the In (I) or the Out (O) point where the playhead is.",
      params: z.object({ sequenceId, which: z.enum(["in", "out"]) }),
      ...editing,
    },
    async ({ sequenceId: id, which }) => {
      await initTimelines();
      const at = playhead();
      edit(id, (d) => {
        if (which === "in") return ops.setInOut(d, { inSec: at, ...(d.outSec !== undefined && d.outSec <= at ? { outSec: null } : {}) });
        return ops.setInOut(d, { outSec: at, ...(d.inSec !== undefined && d.inSec >= at ? { inSec: null } : {}) });
      });
    },
  );
}

