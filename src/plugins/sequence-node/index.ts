/**
 * Activation of the sequence-node plugin (2026-09-17): the `sequence` data
 * type, the `seq.sequence` node type with its card, the five commands, the
 * Inspector preview (the Studio's player for a sequence card), the rows in
 * a card's right-click menu, and one automatic gesture: a video wired into a
 * sequence card's left port joins its timeline. Everything through ctx, so
 * the host removes it all on deactivate — the header's chips function and
 * the cards' plugin facts (facts.ts) through the returned disposer.
 *
 * The card is drawn by the node shell (the node standard S8): a fixed
 * 280 x 360 box, a bar header (the Stack icon, the card's name, the
 * "current" chip), the note badge and the ports; its bodies (SequenceStill /
 * SequenceLive) draw the fanned deck, the lanes and the facts row from the
 * box and the card's plugin facts.
 */
import type { Activate } from "../../kernel/plugins/context";
import type { DataTypeManifest, NodeTypeManifest } from "../../kernel/protocol/manifests";
import { NOTE_IN } from "../../kernel/protocol/nodeUi";
import { isReadyAudio, isReadyImage, isReadyVideo } from "../../kernel/media/pool";
import { canvasIndex } from "../../state/canvasIndex";
import { manifest, NODE_SEQUENCE } from "./manifest";
import { registerSeqCommands } from "./commands";
import { registerChipsFn, unregisterChipsFn } from "../../kernel/registry/nodeTypes";
import { SequenceLive } from "./SequenceLive";
import { SequenceStill } from "./SequenceStill";
import { SequencePreview } from "./SequencePreview";
import { armSeqFacts, catchUpCardNames } from "./facts";
import { SEQ_CHIPS_ID, seqChips } from "./summary";
import { currentSequenceNode, useSequenceNodes } from "./store";

export const SEQ_DATA_TYPES: DataTypeManifest[] = [{ id: "sequence", name: "Sequence", color: "#c9a8ff", description: "a multi-track timeline made on the canvas (a sequence card)" }];

export const SEQ_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: NODE_SEQUENCE,
    name: "Sequence",
    category: "media",
    ports: [NOTE_IN, { id: "in", dataType: "video", direction: "in", capacity: "many", label: "Videos" }, { id: "out", dataType: "sequence", direction: "out", capacity: "many", label: "Sequence" }],
    defaultInPort: "in",
    defaults: { name: "", sequenceId: "", status: "ready" },
    agent: {
      description: "A sequence card: a multi-track timeline of the videos around it (data.sequenceId names the Studio document; every studio.* command edits it). seq.create makes one from videos, seq.addTo appends, seq.setCurrent opens it under the canvas.",
      paramsHint: "data.sequenceId (the Studio document), data.name — read-only; edit the timeline with studio.* on that sequenceId.",
    },
    ui: {
      component: "SequenceLive",
      still: "SequenceStill",
      // a portrait card whose deck is laid out from the box (deck.ts), so it is never cut
      size: { mode: "fixed", w: 280, h: 360 },
      header: { variant: "bar", icon: "Stack", title: "displayName", chipsFn: SEQ_CHIPS_ID },
      status: { pill: "none" },
      // the posters of its clips, drawn by its bodies (the shell's media layer draws no picture for a deck)
      media: { picture: "deck", hover: "none" },
      badges: ["note"],
      minimapColor: "#c9a8ff",
    },
  },
];

export const activate: Activate = (ctx) => {
  for (const t of SEQ_DATA_TYPES) ctx.dataTypes.register(t);
  // the header's chips function the manifest names — registered BEFORE the node type (registerNodeType checks the reference)
  registerChipsFn(SEQ_CHIPS_ID, seqChips);
  for (const m of SEQ_NODE_TYPES) ctx.nodeTypes.register(m, { SequenceLive, SequenceStill });
  // every card's summary (facts.ext["seq.summary"]): one subscription to the Studio's documents for all cards
  const disarmFacts = armSeqFacts();
  registerSeqCommands(ctx);
  ctx.inspector.registerPreview({ id: "sequence-player", appliesTo: { nodeTypes: [NODE_SEQUENCE] }, component: SequencePreview, order: 10 });
  // the rows in a card's right-click menu: for media cards, "Edit in a new sequence" (+ "Add to the current sequence" when one exists); for a sequence card, its own
  ctx.nodeMenus.add({
    id: "sequence-node",
    order: 40,
    items: ({ clicked, nodes }) => {
      if (clicked.type === NODE_SEQUENCE) {
        return [
          { label: "Open this sequence", run: () => void ctx.commands.dispatch("seq.setCurrent", { nodeId: clicked.id }) },
          { label: "Add videos…", run: () => void ctx.commands.dispatch("seq.pickVideos", { sequenceNodeId: clicked.id }) },
          { label: "Open in the Studio", run: () => void ctx.commands.dispatch("studio.openSequence", { sequenceId: clicked.data.sequenceId }).then(() => ctx.commands.dispatch("view.set", { view: "studio" })) },
        ];
      }
      const media = nodes.filter((n) => isReadyVideo(n) || isReadyAudio(n) || isReadyImage(n)).map((n) => n.id);
      if (media.length === 0) return [];
      const n = media.length > 1 ? ` (${media.length})` : "";
      // 2026-09-18: ONE row, "Edit in sequence ▸", whose flyout lists a new sequence and every sequence card of this canvas (● = the current one)
      const all = canvasIndex.current().nodes;
      const cur = currentSequenceNode(all as never, useSequenceNodes.getState().currentId, NODE_SEQUENCE);
      const cards = all.filter((c) => c.type === NODE_SEQUENCE);
      return [
        {
          label: `Edit in sequence${n}`,
          children: [
            { label: "New sequence", run: () => void ctx.commands.dispatch("seq.create", { nodeIds: media }) },
            ...cards.map((c) => ({
              label: `${cur?.id === c.id ? "● " : ""}${(c.data as { name?: string }).name || "Sequence"}`,
              run: () => void ctx.commands.dispatch("seq.addTo", { nodeIds: media, sequenceNodeId: c.id }),
            })),
          ],
        },
      ];
    },
  });
  // a card saved with an older name takes its sequence's name when its canvas opens (the Studio re-reads documents only on a project change, C7)
  ctx.events.on("canvas.opened", () => void catchUpCardNames());
  // a video wired into a sequence card joins it
  ctx.events.on("canvas.edgeCreated", (e) => {
    const p = e.payload as { edgeId: string; source: string; target: string; kind?: string };
    if (p.kind !== "ref") return;
    const dst = canvasIndex.current().nodeById.get(p.target);
    if (!dst || dst.type !== NODE_SEQUENCE) return;
    void ctx.commands.dispatch("seq.addTo", { nodeIds: [p.source], sequenceNodeId: dst.id });
  });
  ctx.log.debug(`sequence-node: ${SEQ_NODE_TYPES.length} node type, ${manifest.contributes.commands!.length} commands`);
  return () => {
    disarmFacts();
    unregisterChipsFn(SEQ_CHIPS_ID);
    useSequenceNodes.getState().setCurrent(null);
  };
};

export { manifest };
