/**
 * Activation of the python-models plugin (PY-3): the three data types, the
 * two header chips functions, the three node types with their card bodies
 * (drawn on the node shell) and the Transcribe executor, the eleven commands,
 * the Inspector's Audio section — every one through ctx (the chips functions
 * through the returned disposer), so the
 * host removes them all on deactivate — and the one automatic gesture: a
 * video connected to a Transcribe card gets its Audio card inserted
 * (`canvas.edgeCreated` → py.insertAudioNode).
 */
import type { Activate } from "../../kernel/plugins/context";
import { canvasStore } from "../../state/canvasStore";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { manifest } from "./manifest";
import { NODE_AUDIO, NODE_TRANSCRIBE, PY_DATA_TYPES, PY_NODE_TYPES } from "./nodeTypes";
import { registerPyCommands } from "./commands";
import { TRANSCRIBE_RUN, transcribeExecutor } from "./executor";
import { registerChipsFn, unregisterChipsFn } from "../../kernel/registry/nodeTypes";
import { AUDIO_CHIPS_ID, audioChips, TRANSCRIPT_CHIPS_ID, transcriptChips } from "./chips";
import { AudioLive } from "./nodes/AudioLive";
import { AudioStill } from "./nodes/AudioStill";
import { TranscribeLive } from "./nodes/TranscribeLive";
import { TranscribeStill } from "./nodes/TranscribeStill";
import { TranscriptLive } from "./nodes/TranscriptLive";
import { TranscriptStill } from "./nodes/TranscriptStill";
import { AudioSection } from "./AudioSection";

export const activate: Activate = (ctx) => {
  for (const t of PY_DATA_TYPES) ctx.dataTypes.register(t);
  // the header chips functions the manifests name — registered BEFORE the node types (registerNodeType checks the reference)
  registerChipsFn(AUDIO_CHIPS_ID, audioChips);
  registerChipsFn(TRANSCRIPT_CHIPS_ID, transcriptChips);
  // the node shell draws each card; these are its bodies — a pure STILL and an interactive LIVE one per type
  const components = { AudioLive, AudioStill, TranscribeLive, TranscribeStill, TranscriptLive, TranscriptStill };
  for (const m of PY_NODE_TYPES) ctx.nodeTypes.register(m, components, m.id === NODE_TRANSCRIBE ? transcribeExecutor : undefined, m.id === NODE_TRANSCRIBE ? TRANSCRIBE_RUN : undefined);
  registerPyCommands(ctx);
  const [audio] = manifest.contributes.inspectorSections!;
  ctx.inspector.registerSection({ ...audio, appliesTo: { dataTypes: ["audio"] }, component: AudioSection }); // 2026-09-17: In / Out / Speed / Volume / Mute — every sound card, an audio asset too (the Words section retired the same day: the card shows its words, the toolbar copies / saves the SRT)
  // a video wired straight into a transcriber gets its Audio card inserted between them (the user's rule)
  ctx.events.on("canvas.edgeCreated", (e) => {
    const p = e.payload as { edgeId: string; source: string; target: string; kind?: string };
    if (p.kind !== "ref") return;
    const cs = canvasStore.getState();
    const dst = cs.nodes.find((n) => n.id === p.target);
    const src = cs.nodes.find((n) => n.id === p.source);
    if (!dst || !src || dst.type !== NODE_TRANSCRIBE || src.type === NODE_AUDIO) return;
    if (mediaTypeOf({ id: src.id, type: src.type, data: src.data as Record<string, unknown> }) !== "video") return;
    void ctx.commands.dispatch("py.insertAudioNode", { edgeId: p.edgeId });
  });
  ctx.log.debug(`python-models: ${PY_DATA_TYPES.length} data types, ${PY_NODE_TYPES.length} node types, ${manifest.contributes.commands!.length} commands`);
  return () => {
    unregisterChipsFn(AUDIO_CHIPS_ID);
    unregisterChipsFn(TRANSCRIPT_CHIPS_ID);
  };
};

export { manifest };
