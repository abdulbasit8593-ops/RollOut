/**
 * The Transcribe card's LIVE body (the node standard S7) — a fixed layout
 * inside the 300x220 box that never reflows between states, in the still
 * body's metrics (TranscribeStill.tsx):
 *
 *   three fields   model / language / vocals — each a button that opens the
 *                  shell's popover with the choices (ChoiceMenu; never a native
 *                  <select>: the browser's popup drew outside the theme and got
 *                  clipped by the card); a pick is a `py.setParams` (I18);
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
import { useRef } from "react";
import { ChevronDown } from "lucide-react";
import { run } from "../../../commands/ui";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { ChoiceMenu } from "../../../canvas/shell/ChoiceMenu";
import { LANGUAGES, VOCALS, WHISPER_MODELS } from "../nodeTypes";
import { LANGUAGE_LABEL, MODEL_LABEL, sourceChip, transcribeFields, transcribeStatusLine, VOCAL_LABEL } from "./TranscribeStill";

type Field = "model" | "language" | "separateVocals";

interface FieldProps {
  field: Field;
  label: string;
  title: string;
  value: string;
  options: readonly string[];
  labels: Readonly<Record<string, string>>;
  disabled: boolean;
  open: (field: Field, anchor: HTMLElement, options: readonly string[], labels: Readonly<Record<string, string>>, value: string) => void;
}

function FieldButton({ field, label, title, value, options, labels, disabled, open }: FieldProps) {
  return (
    <div className="py-tx-row py-tx-field" data-label={label} title={title}>
      <button className="py-tx-choice nodrag" disabled={disabled} onClick={(e) => open(field, e.currentTarget, options, labels, value)}>
        <span className="py-tx-choice-text">{labels[value] ?? value}</span>
        <ChevronDown size={12} aria-hidden />
      </button>
    </div>
  );
}

export function TranscribeLive({ id, data, facts, status, popover }: LiveBodyProps) {
  const f = transcribeFields(data);
  const connected = facts.inputConnected;
  const busy = status.live;
  const line = transcribeStatusLine(status, connected);
  const patch = (p: Record<string, string>) => void run("py.setParams", { nodeId: id, patch: p });
  const openField = useRef<Field | null>(null);
  /** open the choices under the field's button (a second press on the same field closes them) */
  const open: FieldProps["open"] = (field, anchor, options, labels, value) => {
    if (popover.isOpen && openField.current === field) {
      popover.close();
      return;
    }
    openField.current = field;
    popover.open(anchor, (close) => (
      <ChoiceMenu
        items={options}
        current={value}
        label={(v) => labels[v] ?? v}
        onPick={(v) => {
          patch({ [field]: v });
          close();
        }}
      />
    ));
  };
  return (
    <div className="py-tx">
      <FieldButton field="model" label="Model" title="The speech model — Parakeet is the default; Whisper large-v3 for languages it does not know" value={f.model} options={WHISPER_MODELS} labels={MODEL_LABEL} disabled={busy} open={open} />
      <FieldButton field="language" label="Language" title="The spoken language — Auto detects it" value={f.language} options={LANGUAGES} labels={LANGUAGE_LABEL} disabled={busy} open={open} />
      <FieldButton field="separateVocals" label="Vocals" title="Separate the vocals from the music before transcribing (Demucs) — the difference for songs" value={f.separateVocals} options={VOCALS} labels={VOCAL_LABEL} disabled={busy} open={open} />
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
