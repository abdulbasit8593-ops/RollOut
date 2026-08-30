/**
 * The Studio plugin's commands (Phase 9, L11): agents can READ and CURATE
 * sequences (list/create/add/move/remove/rename), but deleting the NAMED
 * sequence and seizing the screen stay human — `deleteSequence` and `play`
 * refuse any dispatch whose source is not the UI. (An agent can still empty a
 * sequence clip by clip; the clips' bytes are untouched either way.) Results carry clip FACTS, never
 * handles (an asset clip's handle may name a disk path — the same privacy
 * stance as the graph whitelist).
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { addToSequence, createSequence, deleteSequence, initStudio, moveClip, playSequence, removeClip, renameSequence, sequenceDuration, useStudio, type Sequence } from "./store";

const ClipShape = z.object({
  nodeId: z.string().optional().describe("the source card (view.revealNode points at it; the card may be gone — the clip still plays)"),
  name: z.string(),
  durationSec: z.number().optional(),
  requested: z.boolean().describe("true = a generated clip: durationSec is the REQUESTED length, not probed"),
  posterKey: z.string().optional(),
});
const SequenceShape = z.object({
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
  clips: z.array(ClipShape),
  durationSec: z.number().describe("summed clip durations (requested seconds for generated clips)"),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const view = (s: Sequence) => ({
  id: s.id,
  name: s.name,
  projectId: s.projectId,
  clips: s.clips.map(({ handle: _handle, in: _in, out: _out, ...facts }) => facts),
  durationSec: sequenceDuration(s),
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
      description: "Every sequence of the open project: name, clips (with the requested-duration marker), total duration. The pool itself is nodes on the canvas — see graph.get.",
      params: z.object({}),
      result: z.array(SequenceShape),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async () => {
      await initStudio();
      return useStudio.getState().sequences.map(view);
    },
  );

  ctx.commands.register(
    {
      name: "createSequence",
      title: "New sequence",
      description: "Create a named sequence from READY videos of the open canvas (pool nodeIds, in the given order). Clips snapshot their handle, name, poster and duration — the sequence outlives its cards.",
      params: z.object({ name: z.string().min(1).describe("the sequence name"), nodeIds: z.array(z.string()).describe("pool nodeIds, in play order (may be empty)") }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ name, nodeIds }) => view(await createSequence(name, nodeIds)),
  );

  ctx.commands.register(
    {
      name: "addToSequence",
      title: "Add clips to a sequence",
      description: "Append READY pool videos (by nodeId, in order) to an existing sequence.",
      params: z.object({ sequenceId: z.string(), nodeIds: z.array(z.string()).min(1).describe("pool nodeIds, in order") }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ sequenceId, nodeIds }) => view(await addToSequence(sequenceId, nodeIds)),
  );

  ctx.commands.register(
    {
      name: "moveClip",
      title: "Reorder a clip",
      description: "Move a clip from one 0-based position to another (the drag and the arrow buttons both dispatch this).",
      params: z.object({ sequenceId: z.string(), from: z.number().int().min(0), to: z.number().int().min(0) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, from, to }) => view(await moveClip(sequenceId, from, to)),
  );

  ctx.commands.register(
    {
      name: "removeClip",
      title: "Remove a clip",
      description: "Remove the clip at a 0-based position from a sequence (the clip's bytes are untouched — only the list entry goes).",
      params: z.object({ sequenceId: z.string(), index: z.number().int().min(0) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, index }) => view(await removeClip(sequenceId, index)),
  );

  ctx.commands.register(
    {
      name: "renameSequence",
      title: "Rename a sequence",
      description: "Give a sequence a new name.",
      params: z.object({ sequenceId: z.string(), name: z.string().min(1) }),
      result: SequenceShape,
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: true,
    },
    async ({ sequenceId, name }) => view(await renameSequence(sequenceId, name)),
  );

  ctx.commands.register(
    {
      name: "deleteSequence",
      title: "Delete a sequence",
      description: "Forget a sequence (its clips' bytes are untouched). UI only — deleting user data is a human decision.",
      params: z.object({ sequenceId: z.string() }),
      result: z.object({ deleted: z.literal(true) }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ sequenceId }, cctx) => {
      uiOnly(cctx.source, "Deleting a sequence");
      await deleteSequence(sequenceId);
      return { deleted: true as const };
    },
  );

  ctx.commands.register(
    {
      name: "play",
      title: "Play a sequence",
      description: "Play the whole sequence through the fullscreen player — one video element, sources swapped clip by clip, as ONE cancellable run (the ✕ in Processes, or close the player). UI only.",
      params: z.object({ sequenceId: z.string() }),
      result: z.object({ runId: z.string(), clips: z.number(), skipped: z.number().describe("clips whose bytes are gone (narrated in the Terminal)") }),
      undo: "none",
      availableWhen: "projectOpen",
      agentVisible: false,
    },
    async ({ sequenceId }, cctx) => {
      uiOnly(cctx.source, "Playing a sequence");
      return playSequence(sequenceId);
    },
  );
}
