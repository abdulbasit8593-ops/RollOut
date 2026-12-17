/**
 * The plugin's commands (namespace `seq`):
 *   seq.create      videos → a new sequence card beside the first one, the videos as its clips; current at once
 *   seq.new         an empty sequence card (the strip's +), then the "Add videos" popup
 *   seq.addTo       append videos to the current sequence card (or a named one)
 *   seq.setCurrent  make a card the current sequence: the strip under the canvas shows it, the Inspector plays it
 *   seq.pickVideos  UI-only: the popup listing this canvas's ready videos to add
 * The timeline document is the Studio's: created through its store, edited
 * through studio.* (one history, one active document).
 */
import { z } from "zod";
import type { Node } from "@xyflow/react";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { isReadyAudio, isReadyImage, isReadyVideo } from "../../kernel/media/pool";
import { canvasStore, cascadeFrom } from "../../state/canvasStore";
import { canvasIndex } from "../../state/canvasIndex";
import { getRf } from "../../canvas/rfInstance";
import { createNode } from "../../canvas/createNode";
import { getNodeType } from "../../kernel/registry/nodeTypes";
import { sizeFor } from "../../kernel/registry/nodeGeometry";
import { newId } from "../../utils/ids";
import { useTimeline } from "../studio/timeline/store";
import { buildCanvasSequence, clipInputOfCard, useCanvasTimeline } from "../studio/canvasSequences";
import { addClip, buildClip } from "../studio/timeline/ops";
import { mainTrack, type TimelineDoc } from "../studio/timeline/model";
import { initStudio, insertSequenceDoc, studioProjectId } from "../studio/store";
import { NODE_SEQUENCE } from "./manifest";
import { currentSequenceNode, docOfNode, nextSequenceNodeName, useSequenceNodes } from "./store";
import { VideoPicker } from "./VideoPicker";

const GAP = 60;
/** the card's declared box (its manifest's ui.size — the one place a sequence card's size lives) */
const cardBox = () => sizeFor(getNodeType(NODE_SEQUENCE)!, {})!;

// a handler reads the graph index (canvasIndex.current()), never a scan of the store's node array
const nodes = () => canvasIndex.current().nodes as Node[];
const byId = (id: string) => canvasIndex.current().nodeById.get(id);
const like = (n: Node) => ({ id: n.id, type: n.type, data: n.data as Record<string, unknown> });
const nodeWidth = (n: Node, fallback: number) => (n.measured?.width as number | undefined) ?? (typeof n.width === "number" ? n.width : fallback);

/** the ready media cards (video or audio) among some ids, in order; other nodes are skipped */
export function readyMedia(ids: string[]): Node[] {
  return ids.map((i) => byId(i)).filter((n): n is Node => !!n && (isReadyVideo(n) || isReadyAudio(n) || isReadyImage(n)));
}

/** 2026-09-18: a sequence card whose document was deleted gets an EMPTY one again (same card, new sequence id) — never a dead card */
async function ensureCardDoc(node: Node): Promise<TimelineDoc> {
  const have = docOfNode(node as never, useTimeline.getState().docs);
  if (have) return have;
  await initStudio();
  const cs = canvasStore.getState();
  const name = ((node.data as { name?: string }).name ?? "").trim() || nextSequenceNodeName(nodes().filter((n) => n.type === NODE_SEQUENCE).map((n) => ((n.data as { name?: string }).name ?? "")));
  let doc = buildCanvasSequence({ projectId: studioProjectId(), canvasId: cs.id ?? "", name });
  doc = { ...doc, origin: { canvasId: cs.id ?? "", nodeId: node.id } };
  await insertSequenceDoc(doc);
  cs.updateNodeData(node.id, { sequenceId: doc.id }); // a background patch: the card names its new timeline
  return doc;
}

function requireSequenceNode(id: string): Node {
  const n = byId(id);
  if (!n) throw new KernelError("NOT_FOUND", `No node "${id}" on the open canvas.`, "");
  if (n.type !== NODE_SEQUENCE) throw new KernelError("UNSUPPORTED_NODE", `Node "${id}" is not a sequence card.`, "Right-click a video → Edit in a new sequence makes one.");
  return n;
}

/** a new sequence card + its document, placed at `pos`; the media cards become its clips (video → the main track, audio → the audio track) */
async function makeSequenceNode(ctx: PluginContext, media: Node[], pos: { x: number; y: number }, name?: string): Promise<{ nodeId: string; sequenceId: string }> {
  await initStudio();
  const cs = canvasStore.getState();
  const nodeId = newId("seq");
  const label = name?.trim() || nextSequenceNodeName(nodes().filter((n) => n.type === NODE_SEQUENCE).map((n) => ((n.data as { name?: string }).name ?? "")));
  let doc = buildCanvasSequence({ projectId: studioProjectId(), canvasId: cs.id ?? "", name: label });
  doc = { ...doc, origin: { canvasId: cs.id ?? "", nodeId } };
  const main = mainTrack(doc)!;
  for (const m of media) {
    const input = clipInputOfCard(like(m));
    if (!input) continue;
    const track = input.kind === "audio" ? doc.tracks.find((t) => t.kind === "audio") ?? main : main;
    try {
      doc = addClip(doc, track.id, input).doc;
    } catch (e) {
      ctx.log.warn(`could not add "${input.name}" to the new sequence`, e instanceof Error ? e.message : String(e));
    }
  }
  await insertSequenceDoc(doc);
  cs.snapshot();
  cs.mutate(
    (d) => ({
      edges: d.edges,
      nodes: [...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), createNode(NODE_SEQUENCE, cascadeFrom(pos, d.nodes), { name: label, sequenceId: doc.id }, { id: nodeId, selected: true })],
    }),
    { snapshot: false },
  );
  useSequenceNodes.getState().setCurrent(nodeId);
  const st = useCanvasTimeline.getState();
  st.setActive(doc.id);
  if (!st.open) st.setOpen(true);
  return { nodeId, sequenceId: doc.id };
}

export function registerSeqCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "create",
      risk: "change",
      title: "Edit in a new sequence",
      description: "Make a sequence card beside the first of these videos with the videos (and audio cards) as its clips, in order — the card becomes the current sequence, the strip under the canvas opens on it. A video's trim and speed carry over.",
      params: z.object({ nodeIds: z.array(z.string()).min(1).describe("ready video / audio cards; other nodes are skipped"), name: z.string().optional().describe('default "Sequence 01" …') }),
      result: z.object({ nodeId: z.string(), sequenceId: z.string() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ nodeIds, name }) => {
      const media = readyMedia(nodeIds);
      if (media.length === 0) throw new KernelError("UNSUPPORTED_NODE", "No ready video or audio card among those nodes.", "");
      const first = media[0];
      const pos = { x: first.position.x + nodeWidth(first, 200) + GAP, y: first.position.y };
      return makeSequenceNode(ctx, media, pos, name);
    },
  );

  ctx.commands.register(
    {
      name: "new",
      risk: "change",
      title: "New sequence card",
      description: "An empty sequence card at a flow position (the middle of the view when omitted) — the + of the strip under the canvas. It becomes the current sequence; with pick (default true) the popup asks which of this canvas's videos to add.",
      params: z.object({ pos: z.object({ x: z.number(), y: z.number() }).optional(), name: z.string().optional(), pick: z.boolean().default(true).describe("open the Add videos popup") }),
      result: z.object({ nodeId: z.string(), sequenceId: z.string() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      structural: true,
      agentVisible: true,
    },
    async ({ pos, name, pick }) => {
      const rf = getRf();
      const box = cardBox();
      const at = pos ?? (rf ? rf.screenToFlowPosition({ x: window.innerWidth / 2 - box.w / 2, y: window.innerHeight / 2 - box.h }) : { x: 200, y: 200 });
      const out = await makeSequenceNode(ctx, [], at, name);
      if (pick) void ctx.commands.dispatch("seq.pickVideos", { sequenceNodeId: out.nodeId });
      return out;
    },
  );

  ctx.commands.register(
    {
      name: "addTo",
      risk: "change",
      title: "Add to the current sequence",
      description: "Append these videos / audio cards to the end of a sequence card's timeline — the current one when none is named (NOT_FOUND when there is none: make one first). Videos go on the main track, audio on the audio track. One undo step in the Studio's history.",
      params: z.object({ nodeIds: z.array(z.string()).min(1).describe("ready video / audio cards; other nodes are skipped"), sequenceNodeId: z.string().optional().describe("a sequence card; default the current one") }),
      result: z.object({ sequenceId: z.string(), added: z.number() }),
      undo: "internal",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeIds, sequenceNodeId }) => {
      await initStudio();
      const target = sequenceNodeId ? requireSequenceNode(sequenceNodeId) : currentSequenceNode(nodes(), useSequenceNodes.getState().currentId, NODE_SEQUENCE);
      if (!target) throw new KernelError("NOT_FOUND", "There is no current sequence.", "Double-click a sequence card to make it current, or right-click a video → Edit in a new sequence.");
      const doc = await ensureCardDoc(target as Node);
      const media = readyMedia(nodeIds);
      if (media.length === 0) throw new KernelError("UNSUPPORTED_NODE", "No ready video or audio card among those nodes.", "");
      const videos = media.filter((m) => clipInputOfCard(like(m))?.kind !== "audio").map((m) => m.id);
      const audios = media.filter((m) => clipInputOfCard(like(m))?.kind === "audio").map((m) => m.id);
      let added = 0;
      if (videos.length) {
        const r = await ctx.commands.dispatch("studio.addClips", { sequenceId: doc.id, nodeIds: videos });
        if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail ?? "");
        added += videos.length;
      }
      if (audios.length) {
        const audioTrack = doc.tracks.find((t) => t.kind === "audio");
        const r = audioTrack ? await ctx.commands.dispatch("studio.addClips", { sequenceId: doc.id, nodeIds: audios, trackId: audioTrack.id }) : await ctx.commands.dispatch("studio.dropClips", { sequenceId: doc.id, nodeIds: audios, kind: "audio", atSec: 0 });
        if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail ?? "");
        added += audios.length;
      }
      useSequenceNodes.getState().setCurrent(target.id);
      return { sequenceId: doc.id, added };
    },
  );

  ctx.commands.register(
    {
      name: "setCurrent",
      risk: "change",
      title: "Open this sequence",
      description: "Make a sequence card the CURRENT sequence: the strip under the canvas opens on its timeline and the Inspector shows its player; later \"Add to the current sequence\" rows append here.",
      params: z.object({ nodeId: z.string().describe("a sequence card") }),
      result: z.object({ sequenceId: z.string() }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: true,
    },
    async ({ nodeId }) => {
      const n = requireSequenceNode(nodeId);
      const seqId = (await ensureCardDoc(n)).id;
      useSequenceNodes.getState().setCurrent(nodeId);
      canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((x) => (x.selected !== (x.id === nodeId) ? { ...x, selected: x.id === nodeId } : x)) }), { snapshot: false });
      const r = await ctx.commands.dispatch("studio.openCanvasSequence", { sequenceId: seqId });
      if (!r.ok) throw new KernelError(r.error.code, r.error.message, r.error.detail ?? "");
      void ctx.commands.dispatch("inspector.reveal", { sub: false });
      return { sequenceId: seqId };
    },
  );

  ctx.commands.register(
    {
      name: "pickVideos",
      risk: "change",
      title: "Add videos…",
      description: "UI-only: the popup listing this canvas's ready videos and audio cards with checkboxes; the chosen ones are appended to the sequence card (seq.addTo).",
      params: z.object({ sequenceNodeId: z.string().optional().describe("a sequence card; default the current one") }),
      undo: "none",
      availableWhen: "canvasOpen",
      agentVisible: false,
    },
    async ({ sequenceNodeId }) => {
      const target = sequenceNodeId ? requireSequenceNode(sequenceNodeId) : currentSequenceNode(nodes(), useSequenceNodes.getState().currentId, NODE_SEQUENCE);
      if (!target) throw new KernelError("NOT_FOUND", "There is no current sequence.", "Double-click a sequence card first.");
      const doc = await ensureCardDoc(target as Node);
      const candidates = nodes().filter((n) => isReadyVideo(n) || isReadyAudio(n) || isReadyImage(n));
      if (candidates.length === 0) {
        ctx.ui.toast("No ready videos on this canvas yet — drop or generate some, then add them.", "warn");
        return;
      }
      const chosen = new Set<string>();
      await ctx.ui.dialog({
        title: `Add to ${doc?.name ?? (target.data as { name?: string }).name ?? "the sequence"}`,
        subtitle: "Tick the videos and audio to append, in the order you tick them.",
        width: 520,
        body: <VideoPicker candidates={candidates.map(like)} onChange={(ids) => { chosen.clear(); for (const i of ids) chosen.add(i); }} />,
        actions: [
          { label: "Cancel" },
          {
            label: "Add the ticked ones",
            primary: true,
            run: async () => {
              if (chosen.size === 0) return false;
              const r = await ctx.commands.dispatch("seq.addTo", { nodeIds: [...chosen], sequenceNodeId: target.id });
              if (!r.ok) {
                ctx.ui.toast(r.error.message, "error");
                return false;
              }
              return true;
            },
          },
        ],
      });
    },
  );
}

/** the strip's + on the canvas: the same as seq.new (the Studio's + calls it by name) */
export const NEW_SEQUENCE_COMMAND = "seq.new";
export { buildClip };
