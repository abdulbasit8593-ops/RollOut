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
import { clipDuration, type TimelineDoc } from "./timeline/model";
import { addToSequence, createSequence, deleteSequence, initStudio, listSequences, mainClips, moveClip, playSequence, removeClip, renameSequence, sequenceDuration, useStudio } from "./store";
import { MEDIA_SORTS, MEDIA_TAB_IDS, sideItemsOf, type MediaTabId } from "./mediaPane/model";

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

  ctx.commands.register(
    {
      name: "addToSequence",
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

  ctx.commands.register(
    {
      name: "deleteSequence",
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

  ctx.commands.register(
    {
      name: "play",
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
