/**
 * Activation of the python-models plugin (PY-3): the three data types, the
 * three node types with their cards and the Transcribe executor, the eight
 * commands, the Inspector's Words section — every one through ctx, so the
 * host removes them all on deactivate — and the one automatic gesture: a
 * video connected to a Transcribe card gets its Audio card inserted
 * (`canvas.edgeCreated` → py.insertAudioNode).
 */
import type { Activate } from "../../kernel/plugins/context";
import { canvasStore } from "../../state/canvasStore";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { manifest } from "./manifest";
import { NODE_AUDIO, NODE_TRANSCRIBE, NODE_TRANSCRIPT, PY_DATA_TYPES, PY_NODE_TYPES } from "./nodeTypes";
import { registerPyCommands } from "./commands";
import { transcribeExecutor } from "./executor";
import { PyAudioNode } from "./nodes/PyAudioNode";
import { PyTranscribeNode } from "./nodes/PyTranscribeNode";
import { PyTranscriptNode } from "./nodes/PyTranscriptNode";
import { WordsSection } from "./WordsSection";
import { AudioSection } from "./AudioSection";

export const activate: Activate = (ctx) => {
  for (const t of PY_DATA_TYPES) ctx.dataTypes.register(t);
  const components = { PyAudioNode, PyTranscribeNode, PyTranscriptNode };
  for (const m of PY_NODE_TYPES) ctx.nodeTypes.register(m, components, m.id === NODE_TRANSCRIBE ? transcribeExecutor : undefined);
  registerPyCommands(ctx);
  const [words, audio] = manifest.contributes.inspectorSections!;
  ctx.inspector.registerSection({ ...words, appliesTo: { nodeTypes: [NODE_TRANSCRIPT] }, component: WordsSection });
  ctx.inspector.registerSection({ ...audio, appliesTo: { dataTypes: ["audio"] }, component: AudioSection }); // 2026-09-17: In / Out / Speed / Volume / Mute — every sound card, an audio asset too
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
};

export { manifest };
