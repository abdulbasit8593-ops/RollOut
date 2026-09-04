/**
 * Details / Provenance (result cards, order 10): the prompt, the model (its
 * catalog label), aspect, the card's place in its batch, "Show run" (the
 * Processes deep link — only when the card recorded a runId) and "Re-run
 * with same settings" (gen.rerun).
 */
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { modelById, videoModelById } from "../../plugins/gen-kit/catalog";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";

export function ProvenanceSection({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const d = (node?.data ?? {}) as { prompt?: string; model?: string; videoModel?: string; aspect?: string; seq?: number; batchId?: string; runId?: string; durationSec?: number; mode?: string };
  const batchSize = useCanvas((s) => (d.batchId ? s.nodes.filter((n) => (n.data as { batchId?: string }).batchId === d.batchId).length : 0));
  if (!node) return null;
  const kind = mediaTypeOf({ id: node.id, type: node.type, data: node.data as Record<string, unknown> });
  const model = kind === "video" ? videoModelById(d.videoModel) : modelById(d.model);
  return (
    <div className="provenance">
      <label className="meta-label">Prompt</label>
      <div className="insp-prompt">{d.prompt?.trim() ? d.prompt : <span className="lib-note">(empty prompt)</span>}</div>
      <div className="meta-facts">
        <div>
          <em>Model</em>
          {model.name || d.model || d.videoModel || "—"}
          {kind === "video" && d.durationSec ? ` · ${d.durationSec}s` : ""}
          {d.mode ? ` · ${d.mode}` : ""}
        </div>
        <div>
          <em>Aspect</em>
          {d.aspect ?? "—"}
        </div>
        <div>
          <em>Batch</em>
          {typeof d.seq === "number" ? `#${d.seq}` : "—"}
          {batchSize > 1 ? ` of ${batchSize}` : ""}
        </div>
      </div>
      <div className="meta-actions">
        {d.runId && (
          <button className="panel-btn" title="Open the Processes tab on the run that made this card" onClick={() => void run("run.show", { runId: d.runId })}>
            Show run
          </button>
        )}
        <button className="panel-btn" title="Run the generator again with exactly these settings" onClick={() => void run("gen.rerun", { nodeId })}>
          Re-run with same settings
        </button>
      </div>
    </div>
  );
}
