/**
 * The Transcribe card's LIVE body (the node standard S7) — a fixed layout
 * inside the 300x220 box that never reflows between states, in the still
 * body's metrics (TranscribeStill.tsx):
 *
 *   three fields   model / language / vocals — each a `py.setParams` (I18);
 *                  disabled while the card has a live run
 *   status line    the worker's progress note, the failure's reason, the done
 *                  summary or the next step (transcribeStatusLine)
 *   foot           the source chip, Cancel while a run is live and
 *                  cancellable (`run.cancel`), Run (`gen.run` → the plugin's
 *                  executor) — disabled while a run is live
 *                  (`status.live`, the run registry) or no source is wired in
 *
 * The shell draws the box, the header with the status pill, the note badge and
 * the ports; the source fact is `facts.inputConnected` (the graph index).
 */
import { run } from "../../../commands/ui";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { LANGUAGES, VOCALS, WHISPER_MODELS } from "../nodeTypes";
import { LANGUAGE_LABEL, MODEL_LABEL, sourceChip, transcribeFields, transcribeStatusLine, VOCAL_LABEL } from "./TranscribeStill";

interface FieldProps {
  label: string;
  title: string;
  value: string;
  options: readonly string[];
  labels: Readonly<Record<string, string>>;
  disabled: boolean;
  onChange: (v: string) => void;
  setEditing: (on: boolean) => void;
}

function Field({ label, title, value, options, labels, disabled, onChange, setEditing }: FieldProps) {
  return (
    <label className="py-tx-row py-tx-field" data-label={label} title={title}>
      <select className="nodrag" value={value} disabled={disabled} onFocus={() => setEditing(true)} onBlur={() => setEditing(false)} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {labels[o] ?? o}
          </option>
        ))}
      </select>
    </label>
  );
}

export function TranscribeLive({ id, data, facts, status, setEditing }: LiveBodyProps) {
  const f = transcribeFields(data);
  const connected = facts.inputConnected;
  const busy = status.live;
  const line = transcribeStatusLine(status, connected);
  const patch = (p: Record<string, string>) => void run("py.setParams", { nodeId: id, patch: p });
  return (
    <div className="py-tx">
      <Field label="Model" title="Whisper model — large-v3 is the best; turbo is much faster on a CPU" value={f.model} options={WHISPER_MODELS} labels={MODEL_LABEL} disabled={busy} onChange={(v) => patch({ model: v })} setEditing={setEditing} />
      <Field label="Language" title="The spoken language — Auto detects it" value={f.language} options={LANGUAGES} labels={LANGUAGE_LABEL} disabled={busy} onChange={(v) => patch({ language: v })} setEditing={setEditing} />
      <Field label="Vocals" title="Separate the vocals from the music before transcribing (Demucs) — the difference for songs" value={f.separateVocals} options={VOCALS} labels={VOCAL_LABEL} disabled={busy} onChange={(v) => patch({ separateVocals: v })} setEditing={setEditing} />
      <div className="py-tx-status" data-tone={line.tone} title={line.text}>
        {line.text}
      </div>
      <div className="py-tx-foot" data-source={sourceChip(connected)}>
        {busy && status.cancellable && (
          <button className="py-tx-cancel nodrag" title="Cancel this transcription" onClick={() => void run("run.cancel", status.runId ? { runId: status.runId } : { nodeId: id })}>
            Cancel
          </button>
        )}
        <button className="py-tx-run nodrag" title={connected ? "Transcribe on this computer (the Python worker)" : "Connect a video or an Audio card first"} disabled={busy || !connected} onClick={() => void run("gen.run", { genId: id })}>
          Run
        </button>
      </div>
    </div>
  );
}
