/**
 * The Transcribe card (PY-3; redesigned 2026-09-16 — the running state used
 * to squeeze the rows). A fixed-height layout that never reflows between
 * states: a head with the status pill (and Cancel while running), three
 * labelled fields (model / language / vocals — each a py.setParams), a
 * status box of constant height (the worker's progress bar + note, the
 * failure reason, the done summary, or the hint), and the foot with Run
 * (gen.run → the plugin's executor). The result appears as a Word-timeline
 * card to its right.
 */
import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/csr/Microphone";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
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

const MODEL_LABEL: Record<string, string> = { auto: "Auto — best for this machine", "large-v3": "large-v3 — best quality", "large-v3-turbo": "large-v3-turbo — fast on a CPU", medium: "medium", small: "small", base: "base — fastest" };
const LANGUAGE_LABEL: Record<string, string> = { auto: "Auto-detect", en: "English", ur: "Urdu", hi: "Hindi", ar: "Arabic", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", tr: "Turkish", ru: "Russian", ja: "Japanese", ko: "Korean", zh: "Chinese" };
const VOCAL_LABEL: Record<string, string> = { auto: "Auto — separate when Demucs is installed", on: "Separate first (songs)", off: "Keep the mix" };
const STATUS_LABEL = { idle: "Idle", running: "Running", done: "Done", failed: "Failed" } as const;

function Field({ label, title, value, options, labels, disabled, onChange }: { label: string; title: string; value: string; options: readonly string[]; labels: Record<string, string>; disabled: boolean; onChange: (v: string) => void }) {
  return (
    <label className="py-field" title={title}>
      <span className="py-field-label">{label}</span>
      <span className="py-field-ctl">
        <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o} value={o}>
              {labels[o] ?? o}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

function PyTranscribeNodeInner({ id, data, selected }: NodeProps) {
  const d = data as Data;
  const connected = useCanvas((s) => s.edges.some((e) => e.target === id && (e.targetHandle === "in" || e.targetHandle == null)));
  const patch = (p: Record<string, string>) => void run("py.setParams", { nodeId: id, patch: p });
  const status = d.status ?? "idle";
  const running = status === "running";
  const pct = Math.max(0, Math.min(100, Math.round(d.progressPct ?? 0)));
  return (
    <div className={`${selected ? "rf-selected" : ""} py-node-wrap`} style={{ width: "100%", height: "100%" }}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className={`py-node py-transcribe is-${status}`}>
        <div className="py-head">
          <MicrophoneIcon size={13} weight={running ? "fill" : "regular"} />
          <span>Transcribe</span>
          <span className="py-chip">Whisper</span>
          <span className="grow" />
          <span className={`py-status ${status}`} title={d.progressNote || d.error || ""}>
            <i />
            {STATUS_LABEL[status]}
          </span>
          {running && (
            <button className="icon-btn nodrag py-cancel" title="Cancel" onClick={() => void run("run.cancel", { nodeId: id })}>
              <XIcon size={12} />
            </button>
          )}
        </div>
        <div className="py-body nodrag">
          <Field label="Model" title="Whisper model — large-v3 is the best; turbo is much faster on a CPU" value={d.model ?? "auto"} options={WHISPER_MODELS} labels={MODEL_LABEL} disabled={running} onChange={(v) => patch({ model: v })} />
          <Field label="Language" title="The spoken language — Auto detects it" value={d.language ?? "auto"} options={LANGUAGES} labels={LANGUAGE_LABEL} disabled={running} onChange={(v) => patch({ language: v })} />
          <Field label="Vocals" title="Separate the vocals from the music before transcribing (Demucs) — the difference for songs" value={d.separateVocals ?? "auto"} options={VOCALS} labels={VOCAL_LABEL} disabled={running} onChange={(v) => patch({ separateVocals: v })} />
        </div>
        <div className={`py-status-box ${status}`}>
          {running ? (
            <>
              <div className="py-bar">
                <div className="py-bar-fill" style={{ width: `${Math.max(1.5, pct)}%` }} />
              </div>
              <div className="py-status-line">
                <span className="ell" title={d.progressNote}>
                  {d.progressNote || "working…"}
                </span>
                <span className="py-pct">{pct}%</span>
              </div>
            </>
          ) : status === "failed" ? (
            <div className="py-status-line failed" title={d.error}>
              <WarningIcon size={13} weight="fill" />
              <span className="py-status-text">{d.error ?? "failed"}</span>
            </div>
          ) : status === "done" ? (
            <div className="py-status-line done">
              <CheckIcon size={13} weight="bold" />
              <span className="ell">{d.progressNote || "done"}</span>
              <span className="py-hint">Run again to redo</span>
            </div>
          ) : (
            <div className="py-status-line idle">
              <span className="ell">{connected ? "Ready — press Run" : "Connect a video; its Audio card appears"}</span>
            </div>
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
