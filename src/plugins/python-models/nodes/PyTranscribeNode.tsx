/**
 * The Transcribe card (PY-3): the model node. A header, the three settings
 * (model / language / vocal separation — each a py.setParams), the state line
 * (idle · running with the worker's progress and a cancel · done · failed
 * with the reason), and Run (gen.run → the plugin's executor). The result
 * appears as a Word-timeline card to its right.
 */
import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/csr/Microphone";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { NoteAnchor, NoteBadge } from "../../../canvas/nodes/noteBits";
import { useCanvas } from "../../../state/canvasStore";
import { run } from "../../../commands/ui";
import { LANGUAGES, VOCALS, WHISPER_MODELS } from "../nodeTypes";

interface Data {
  model?: string;
  language?: string;
  separateVocals?: string;
  status?: "idle" | "running" | "done" | "failed";
  progressPct?: number | null;
  progressNote?: string;
  error?: string;
}

const MODEL_LABEL: Record<string, string> = { auto: "Auto (best for this machine)", "large-v3": "large-v3 (best quality)", "large-v3-turbo": "large-v3-turbo (fast, CPU-friendly)", medium: "medium", small: "small", base: "base (fastest)" };
const VOCAL_LABEL: Record<string, string> = { auto: "Vocals: auto (Demucs when installed)", on: "Vocals: separate first (songs)", off: "Vocals: keep the mix" };

function PyTranscribeNodeInner({ id, data, selected }: NodeProps) {
  const d = data as Data;
  const connected = useCanvas((s) => s.edges.some((e) => e.target === id && (e.targetHandle === "in" || e.targetHandle == null)));
  const patch = (p: Record<string, string>) => void run("py.setParams", { nodeId: id, patch: p });
  const running = d.status === "running";
  return (
    <div className={`${selected ? "rf-selected" : ""} py-node-wrap`} style={{ width: "100%", height: "100%" }}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className={`py-node py-transcribe${running ? " running" : ""}${d.status === "failed" ? " failed" : ""}`}>
        <div className="py-head">
          <MicrophoneIcon size={13} weight={running ? "fill" : "regular"} />
          <span>Transcribe</span>
          <span className="py-chip">Whisper</span>
          <span className="grow" />
          {running && (
            <button className="icon-btn nodrag" title="Cancel" onClick={() => void run("run.cancel", { nodeId: id })}>
              <XIcon size={12} />
            </button>
          )}
        </div>
        <div className="py-body nodrag">
          <select className="py-select" value={d.model ?? "auto"} title="Whisper model — large-v3 is the best; turbo is much faster on a CPU" onChange={(e) => patch({ model: e.target.value })} disabled={running}>
            {WHISPER_MODELS.map((m) => (
              <option key={m} value={m}>
                {MODEL_LABEL[m] ?? m}
              </option>
            ))}
          </select>
          <div className="py-row">
            <select className="py-select" value={d.language ?? "auto"} title="Language — auto detects it" onChange={(e) => patch({ language: e.target.value })} disabled={running}>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l === "auto" ? "Language: auto" : l}
                </option>
              ))}
            </select>
            <select className="py-select" value={d.separateVocals ?? "auto"} title="Separate the vocals from the music before transcribing (Demucs) — the difference for songs" onChange={(e) => patch({ separateVocals: e.target.value })} disabled={running}>
              {VOCALS.map((v) => (
                <option key={v} value={v}>
                  {VOCAL_LABEL[v]}
                </option>
              ))}
            </select>
          </div>
          {running ? (
            <div className="py-progress" title={d.progressNote}>
              <div className="py-progress-bar" style={{ width: `${Math.max(2, d.progressPct ?? 2)}%` }} />
              <span className="py-progress-note ell">{d.progressNote || "working…"}</span>
            </div>
          ) : d.status === "failed" ? (
            <div className="py-state failed" title={d.error}>
              {d.error ?? "failed"}
            </div>
          ) : d.status === "done" ? (
            <div className="py-state done">{d.progressNote || "done"} · Run again to redo</div>
          ) : (
            <div className="py-state">{connected ? "Ready — press Run" : "Connect a video (its Audio card appears) and press Run"}</div>
          )}
        </div>
        <div className="py-foot nodrag">
          <span className="chip-info">{connected ? "1 source" : "no source"}</span>
          <span className="grow" />
          <button className="run-btn" title="Transcribe on this computer (the Python worker)" disabled={running || !connected} onClick={() => void run("gen.run", { genId: id })}>
            Run
          </button>
        </div>
      </div>
      <Handle type="target" position={Position.Left} id="in" className="media-out-handle" title="Audio or video in" />
      <Handle type="source" position={Position.Right} id="out" className="tiny-handle" />
    </div>
  );
}

export const PyTranscribeNode = memo(PyTranscribeNodeInner);
