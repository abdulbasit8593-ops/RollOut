/**
 * The Studio plugin's Phase 9 commands (L11), kept word for word so saved
 * recipes and agents keep working after FP2-4: agents can READ and CURATE
 * sequences (list/create/add/move/remove/rename) — a "sequence" being the
 * timeline's MAIN TRACK — but deleting the NAMED sequence and seizing the
 * screen stay human: `deleteSequence` and `play` refuse any dispatch whose
 * source is not the UI. Results carry clip FACTS, never handles (an asset
 * clip's handle may name a disk path — the same privacy stance as the graph
 * whitelist). The timeline's own vocabulary is timeline/commands.ts.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { MediaHandleSchema } from "../../kernel/protocol/media";
import { newId } from "../../kernel/protocol/ids";
import { MIN_CLIP_SEC, clipDuration, mainTrack, type TimelineDoc } from "./timeline/model";
import { addClip, createDoc, type ClipInput } from "./timeline/ops";
import { manifest } from "./manifest";
import { addToSequence, createCanvasSequence, createSequence, deleteSequence, duplicateSequence, ensureCanvasSequenceFor, initStudio, insertSequenceDoc, insertSequenceDocForProject, listSequences, mainClips, moveClip, playSequence, removeClip, renameSequence, sequenceDuration, studioProjectId, useStudio } from "./store";
import { canvasSequencesOf, useCanvasTimeline } from "./canvasSequences";
import { nextSequenceName } from "./SequenceTabs";
import { canvasStore } from "../../state/canvasStore";
import { MEDIA_SORTS, MEDIA_TAB_IDS, sideItemsOf, type MediaTabId } from "./mediaPane/model";
import { exportFileName, exportPathFor, planExport } from "./timeline/exportPure";
import { renderAudio, renderVideo } from "./timeline/exportRender";
import { docOf, useTimeline } from "./timeline/store";
import { useProjects } from "../../projects/projectsStore";
import { isTauri } from "../../platform/platform";

const ClipShape = z.object({
  id: z.string().describe("the clip id — the timeline commands (studio.splitClips …) address it"),
  nodeId: z.string().optional().describe("the source card (view.revealNode points at it; the card may be gone — the clip still plays)"),
  name: z.string(),
  durationSec: z.number().optional().describe("seconds on the timeline (trim and speed applied)"),
  requested: z.boolean().describe("true = a generated clip: the source length is the REQUESTED one, not probed"),
  posterKey: z.string().optional(),
});
const SequenceShape = z.object({
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
  clips: z.array(ClipShape).describe("the main track, in order"),
  durationSec: z.number().describe("the main track's length"),
  tracks: z.number().describe("how many tracks the timeline has (studio.getTimeline for all of it)"),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export const view = (s: TimelineDoc) => ({
  id: s.id,
  name: s.name,
  projectId: s.projectId,
  clips: mainClips(s).map((c) => ({ id: c.id, ...(c.nodeId ? { nodeId: c.nodeId } : {}), name: c.name, durationSec: clipDuration(c), requested: !!c.requested, ...(c.posterKey ? { posterKey: c.posterKey } : {}) })),
  durationSec: sequenceDuration(s),
  tracks: s.tracks.length,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});

export function registerStudioCommands(ctx: PluginContext): void {
  const uiOnly = (source: string, what: string): void => {
    if (source !== "ui") throw new KernelError("REJECTED", `${what} needs the app UI.`, "Agents may list and curate sequences; deleting user data and taking over the screen stay human.");
  };

  ctx.commands.register(
    {
      name: "listSequences",
      risk: "read",
      title: "List sequences",
      description: "Every sequence (timeline) of the open project, oldest first, with its main track's clips.",
      params: z.object({}),
      result: z.array(SequenceShape),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async () => {
      await initStudio();
      return listSequences().map(view);
    },
  );

  ctx.commands.register(
    {
      name: "createSequence",
      risk: "change",
      title: "Create a sequence",
      description: "Create a named timeline in the open project from pool cards (READY videos of the open canvas), placed in order on its main track. Empty nodeIds = an empty timeline.",
      params: z.object({ name: z.string().min(1).describe("a name"), nodeIds: z.array(z.string()).describe("pool node ids, in play order") }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ name, nodeIds }) => {
      await initStudio();
      return view(await createSequence(name, nodeIds));
    },
  );

  const MediaClipSchema = z.object({
    handle: MediaHandleSchema.describe("the media: stored bytes, a file on disk or a URL"),
    kind: z.enum(["video", "image", "audio"]).describe("what the media is"),
    label: z.string().min(1).max(200).optional().describe("the clip's name on the timeline; default its kind and place"),
    durationSec: z.number().positive().optional().describe("seconds the clip plays on the timeline, from the start of the media: a video or a sound is trimmed to it, a picture holds that long; default the whole media (a picture 3 s)"),
    posterKey: z.string().min(1).optional().describe("the media's stored poster (a video's picture on its timeline tile)"),
  });
  ctx.commands.register(
    {
      name: "createSequenceFromMedia",
      risk: "change",
      title: "New sequence from media",
      description: "Create a NEW timeline in the open project from media handles rather than canvas cards (a plan's approved takes — plan.cut uses it): each clip in the order given on the main track (a sound on the audio track), trimmed to its durationSec. open: true makes it the Studio's active timeline and shows the Studio tab. Returns the sequence id and the clip ids, in order.",
      params: z.object({
        name: z.string().min(1).max(200).describe("the timeline's name"),
        clips: z.array(MediaClipSchema).min(1).max(2000).describe("the clips, in play order"),
        open: z.boolean().optional().describe("make it the active timeline and show the Studio tab (default false)"),
        projectId: z.string().optional().describe("target project id (for importing into a closed project); defaults to the open project"),
        width: z.number().int().min(16).max(8192).optional().describe("sequence frame width in px"),
        height: z.number().int().min(16).max(8192).optional().describe("sequence frame height in px"),
      }),
      result: z.object({ sequenceId: z.string().describe("the new timeline (studio.getTimeline reads it)"), clipIds: z.array(z.string()).describe("the new clips, in the order given") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ name, clips, open, projectId, width, height }) => {
      await initStudio();
      const targetProjectId = projectId ?? studioProjectId();
      const isActive = useProjects.getState().activeId === targetProjectId;
      let doc = createDoc({
        id: newId("seq"),
        projectId: targetProjectId,
        name,
        now: Date.now(),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
      });
      const main = mainTrack(doc)!;
      const sound = doc.tracks.find((t) => t.kind === "audio");
      const clipIds: string[] = [];
      clips.forEach((c, i) => {
        const input: ClipInput = {
          kind: c.kind,
          name: c.label ?? `${c.kind} ${i + 1}`,
          handle: c.handle,
          ...(c.posterKey ? { posterKey: c.posterKey } : {}),
          ...(c.durationSec !== undefined ? { outSec: Math.max(MIN_CLIP_SEC, c.durationSec) } : {}),
        };
        const placed = addClip(doc, (c.kind === "audio" && sound ? sound : main).id, input);
        doc = placed.doc;
        clipIds.push(placed.clipId);
      });
      if (isActive) {
        await insertSequenceDoc(doc);
        if (open) {
          // as studio.openSequence does: its tab comes back and it is the timeline being edited; then the Studio tab shows
          useStudio.getState().openSeq(doc.id);
          useTimeline.getState().setActive(doc.id);
          const tab = manifest.contributes.tabs?.[0]?.id;
          if (tab && ctx.commands.has("view.set")) void ctx.commands.dispatch("view.set", { view: tab }).catch(() => undefined);
        }
      } else {
        await insertSequenceDocForProject(doc);
      }
      return { sequenceId: doc.id, clipIds };
    },
  );

  ctx.commands.register(
    {
      name: "addToSequence",
      risk: "change",
      title: "Add clips to a sequence",
      description: "Append pool cards to the end of a timeline's main track.",
      params: z.object({ sequenceId: z.string(), nodeIds: z.array(z.string()).min(1) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ sequenceId, nodeIds }) => {
      await initStudio();
      return view(await addToSequence(sequenceId, nodeIds));
    },
  );

  ctx.commands.register(
    {
      name: "moveClip",
      risk: "change",
      title: "Reorder a clip",
      description: "Move the main track's clip at index `from` to index `to` (0-based). The timeline's studio.moveClipTo addresses clips by id and any track.",
      params: z.object({ sequenceId: z.string(), from: z.number().int().min(0), to: z.number().int().min(0) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, from, to }) => {
      await initStudio();
      return view(await moveClip(sequenceId, from, to));
    },
  );

  ctx.commands.register(
    {
      name: "removeClip",
      risk: "change",
      title: "Remove a clip",
      description: "Remove the main track's clip at an index (0-based); the bytes stay wherever they were.",
      params: z.object({ sequenceId: z.string(), index: z.number().int().min(0) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, index }) => {
      await initStudio();
      return view(await removeClip(sequenceId, index));
    },
  );

  ctx.commands.register(
    {
      name: "renameSequence",
      risk: "change",
      title: "Rename a sequence",
      description: "Set a sequence's name.",
      params: z.object({ sequenceId: z.string(), name: z.string().min(1) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, name }) => {
      await initStudio();
      return view(await renameSequence(sequenceId, name));
    },
  );

  // 2026-09-17: the timeline UNDER THE CANVAS — canvas sequences (a card's own, or free ones), the panel's door (Ctrl+R)
  ctx.commands.register(
    {
      name: "toggleCanvasTimeline",
      risk: "change",
      title: "Canvas timeline",
      description: "Show or hide the timeline under the canvas (Ctrl+R): the selected video card's own sequence — its clip on the main track, sound inside it, more tracks and drops welcome — with its captions as a lane, the tabs of this canvas's sequences, and a compact player. The dock toolbar makes room while it shows.",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / hidden (false); omit to flip") }),
      result: z.object({ open: z.boolean() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    ({ open }) => {
      const next = open ?? !useCanvasTimeline.getState().open;
      useCanvasTimeline.getState().setOpen(next);
      return { open: next };
    },
  );

  ctx.commands.register(
    {
      name: "openCanvasSequence",
      risk: "change",
      title: "Open a canvas sequence",
      description: "Show a canvas sequence in the timeline under the canvas: a video card's own (`nodeId` — built on first use from the card, its trim and speed carried; `rebuild` makes it again from the card) or a sequence by id. Opens the panel.",
      params: z.object({ nodeId: z.string().optional().describe("a video card"), sequenceId: z.string().optional().describe("a canvas sequence id"), rebuild: z.boolean().optional().describe("with nodeId: build the card's sequence again from the card") }),
      result: z.object({ sequenceId: z.string() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId, sequenceId, rebuild }) => {
      await initStudio();
      let id = sequenceId;
      if (nodeId) id = (await ensureCanvasSequenceFor(nodeId, rebuild)).id;
      if (!id) throw new KernelError("BAD_PARAMS", "Name a video card (nodeId) or a sequence (sequenceId).", "");
      const doc = docOf(id);
      if (!doc.origin) throw new KernelError("BAD_PARAMS", `"${doc.name}" is a Studio sequence, not a canvas one.`, "Open it on the Studio tab (studio.openSequence).");
      const st = useCanvasTimeline.getState();
      st.setActive(id);
      if (!st.open) st.setOpen(true);
      useTimeline.getState().setActive(id); // the document being edited now (the strip's effect does the same when it mounts)
      return { sequenceId: id };
    },
  );

  ctx.commands.register(
    {
      name: "createCanvasSequence",
      risk: "change",
      title: "New canvas timeline",
      description: "A new free sequence under the canvas (named for you unless given — \"Timeline 01\" …), opened at once; drop cards onto it. It appears in the Studio's Media › Subprojects as a compound entry.",
      params: z.object({ name: z.string().min(1).optional() }),
      result: z.object({ sequenceId: z.string(), name: z.string() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ name }) => {
      await initStudio();
      const mine = canvasSequencesOf(useTimeline.getState().docs, canvasStore.getState().id);
      const doc = await createCanvasSequence(name ?? nextSequenceName(mine.map((d) => d.name)));
      const st = useCanvasTimeline.getState();
      st.setActive(doc.id);
      if (!st.open) st.setOpen(true);
      return { sequenceId: doc.id, name: doc.name };
    },
  );

  ctx.commands.register(
    {
      name: "duplicateSequence",
      risk: "change",
      title: "Duplicate a sequence",
      description: "A copy of a sequence with fresh ids (named \"<name> copy\" unless a name is given); the copy opens.",
      params: z.object({ sequenceId: z.string(), name: z.string().min(1).optional() }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, name }) => {
      await initStudio();
      const copy = await duplicateSequence(sequenceId, name);
      useTimeline.getState().setActive(copy.id);
      return view(copy);
    },
  );

  ctx.commands.register(
    {
      name: "deleteSequence",
      risk: "change",
      title: "Delete a sequence",
      description: "Delete a sequence (its timeline and history). A user's decision: UI only.",
      params: z.object({ sequenceId: z.string() }),
      result: z.object({ deleted: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ sequenceId }, cctx) => {
      uiOnly(cctx.source, "Deleting a sequence");
      await initStudio();
      await deleteSequence(sequenceId);
      return { deleted: true as const };
    },
  );

  // 2026-09-16: the Media pane's view — CapCut's tab strip, each tab's sidebar, the search, the sort, grid / list
  ctx.commands.register(
    {
      name: "setMediaView",
      risk: "change",
      title: "Media pane view",
      description: "Set the Studio's Media pane: the top tab (media, audio, text, stickers, effects, transitions, captions, filters, adjustment, templates, ai-avatar), the tab's sidebar item, the search query (words match the name, #tags, @categories, the node type, the length), the sort (added | name | duration) and its direction, grid or list. Omitted fields keep their value.",
      params: z
        .object({
          tab: z.enum(MEDIA_TAB_IDS as [MediaTabId, ...MediaTabId[]]).optional(),
          side: z.string().optional().describe("a sidebar item id of the (new or current) tab — studio.setMediaView refuses an unknown one"),
          query: z.string().max(200).optional(),
          sort: z.enum(MEDIA_SORTS as ["added", "name", "duration"]).optional(),
          dir: z.enum(["asc", "desc"]).optional(),
          layout: z.enum(["grid", "list"]).optional().describe("grid | list"),
        })
        .strict(),
      result: z.object({ tab: z.string(), side: z.string(), query: z.string(), sort: z.string(), dir: z.string(), layout: z.string() }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    ({ tab, side, query, sort, dir, layout }) => {
      const st = useStudio.getState();
      const nextTab = tab ?? st.mediaView.tab;
      if (side !== undefined && !sideItemsOf(nextTab).some((i) => i.id === side)) throw new KernelError("BAD_PARAMS", `The ${nextTab} tab has no sidebar item "${side}".`, sideItemsOf(nextTab).map((i) => i.id).join(", "));
      st.setMediaView({ tab, side, query, sort, dir, layout });
      const v = useStudio.getState().mediaView;
      return { tab: v.tab, side: v.side[v.tab] ?? "", query: v.query, sort: v.sort, dir: v.dir, layout: v.layout };
    },
  );

  // 2026-09-16: the export — the whole timeline (inside In / Out when set) or the selected clips; video + audio, video only, audio only
  ctx.commands.register(
    {
      name: "export",
      risk: "change",
      title: "Export…",
      description: "Render the timeline (inside its In / Out points when set) or the selected clips to a file: video + audio or video only as MP4 (WebM when the WebView cannot write MP4) recorded in real time from the same compositor the preview uses, or audio only as an exact offline WAV mix. One cancellable run (it takes as long as the cut plays). The file goes to `path` when given — the extension follows the format — else to the file a save dialog picks, which only the app's own UI can open: an agent gives a path. Desktop only.",
      params: z.object({
        sequenceId: z.string().optional(),
        what: z.enum(["timeline", "selection"]).default("timeline"),
        include: z.enum(["video+audio", "video", "audio"]).default("video+audio"),
        fps: z.number().int().min(10).max(60).optional().describe("the recording's frame rate (default: the timeline's fps)"),
        path: z.string().optional().describe("absolute path of the file to write (.mp4 / .webm / .wav follow the format — a different extension is replaced); omitted = a save dialog (UI only)"),
      }),
      result: z.object({ runId: z.string(), path: z.string().nullable(), durationSec: z.number(), bytes: z.number() }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, what, include, fps, path }, cctx) => {
      // 2026-10-11: an agent exports too — it names the file; the save dialog stays the UI's
      const given = path?.trim() || null;
      if (!given && cctx.source !== "ui") throw new KernelError("BAD_PARAMS", "Give a path to write the export to.", "Only the app's own UI can open a save dialog; pass { path: \"C:\\\\…\\\\cut.mp4\" } — the extension follows the format (mp4 / webm / wav).");
      if (!isTauri) throw new KernelError("NOT_AVAILABLE", "Exporting a file needs the desktop app.", "");
      await initStudio();
      const tl = useTimeline.getState();
      const doc = docOf(sequenceId ?? tl.activeId ?? "");
      let plan;
      try {
        plan = planExport(doc, what, include, tl.selection);
      } catch (e) {
        throw new KernelError("BAD_PARAMS", e instanceof Error ? e.message : String(e), what === "selection" ? "Select clips on the timeline first." : "Add clips first.");
      }
      const label = `Export ${what === "selection" ? "the selection of" : ""} "${doc.name}" (${include})`;
      const run = ctx.runs.start("studio.export", label);
      run.started(); // the render begins now (runs start queued)
      try {
        const out = include === "audio" ? await renderAudio(plan, run, ctx) : await renderVideo(plan, run, ctx, fps ?? doc.fps);
        const { writeFile } = await import("@tauri-apps/plugin-fs");
        let target: string | null = given ? exportPathFor(given, out.ext) : null;
        if (!target) {
          const { save } = await import("@tauri-apps/plugin-dialog");
          target = await save({ defaultPath: exportFileName(doc.name, what, include, out.ext), filters: [{ name: out.ext.toUpperCase(), extensions: [out.ext] }] });
        }
        if (!target) {
          run.done();
          return { runId: run.runId, path: null, durationSec: out.durationSec, bytes: out.bytes.byteLength };
        }
        await writeFile(target, out.bytes);
        run.progress(100, target);
        run.done();
        ctx.ui.toast(`Exported ${target}`);
        ctx.log.info(`exported "${doc.name}" → ${target} (${out.mime}, ${Math.round(out.bytes.byteLength / 1024)} KB, ${out.durationSec.toFixed(1)} s)`);
        return { runId: run.runId, path: target, durationSec: out.durationSec, bytes: out.bytes.byteLength };
      } catch (e) {
        run.fail(e);
        throw e;
      }
    },
  );

  ctx.commands.register(
    {
      name: "play",
      risk: "change",
      title: "Play a sequence",
      description: "Watch the main track big: one cancellable run through the fullscreen player (Esc, ✕ or Processes stops it). UI only.",
      params: z.object({ sequenceId: z.string() }),
      result: z.object({ runId: z.string(), clips: z.number(), skipped: z.number().describe("clips whose bytes are gone") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ sequenceId }, cctx) => {
      uiOnly(cctx.source, "Playing a sequence");
      await initStudio();
      return playSequence(sequenceId);
    },
  );
}
