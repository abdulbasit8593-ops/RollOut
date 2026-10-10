/**
 * The Transcribe card's LIVE body (the node standard S7) — a fixed layout
 * inside the 320x156 box that never reflows between states, in the still
 * body's metrics (TranscribeStill.tsx):
 *
 *   status block   the headline, the longer words, the determinate track
 *                  (transcribeStatusLine / TranscribeStatus)
 *   actions row    (live only — a resting card shows none, as a resting
 *                  generator shows none) the source chip, Cancel while a run is live and
 *                  cancellable (`run.cancel`), Run (`gen.run` → the plugin's
 *                  executor) — disabled while a run is live (`status.live`,
 *                  the run registry) or no source is wired in
 *   settings bar   model / language / vocals — each a bar pill that opens the
 *                  shell's popover with the choices (ChoiceMenu; never a native
 *                  <select>: the browser's popup drew outside the theme and got
 *                  clipped by the card); a pick is a `py.setParams` (I18);
 *                  disabled while the card has a live run
 *
 * The shell draws the box, the header with the status pill and the ports;
 * the source fact is `facts.inputConnected` (the graph index).
 */
import { useRef } from "react";
import { run } from "../../../commands/ui";
import type { LiveBodyProps } from "../../../canvas/shell/types";
import { ChoiceMenu } from "../../../canvas/shell/ChoiceMenu";
import { LANGUAGES, VOCALS, WHISPER_MODELS } from "../nodeTypes";
import { LANGUAGE_LABEL, MODEL_LABEL, MODEL_SHORT, sourceChip, TranscribeStatus, transcribeFields, transcribeStatusLine, VOCAL_LABEL, VOCAL_SHORT } from "./TranscribeStill";

type Field = "model" | "language" | "separateVocals";

interface FieldProps {
  field: Field;
  title: string;
  value: string;
  options: readonly string[];
  /** the menu's words */
  labels: Readonly<Record<string, string>>;
  /** the pill's words */
  short: Readonly<Record<string, string>>;
  strong?: boolean;
  disabled: boolean;
  open: (field: Field, anchor: HTMLElement, options: readonly string[], labels: Readonly<Record<string, string>>, value: string) => void;
}

function FieldButton({ field, title, value, options, labels, short, strong, disabled, open }: FieldProps) {
  return (
    <button className={`pill-btn${strong ? " strong" : ""} has-chev py-tx-choice nodrag`} disabled={disabled} title={title} onClick={(e) => open(field, e.currentTarget, options, labels, value)}>
      {short[value] ?? value}
    </button>
  );
}

export function TranscribeLive({ id, data, facts, status, popover }: LiveBodyProps) {
  const f = transcribeFields(data);
  const connected = facts.inputConnected;
  const busy = status.live;
  const line = transcribeStatusLine(status, connected);
  const patch = (p: Record<string, string>) => void run("py.setParams", { nodeId: id, patch: p });
  const openField = useRef<Field | null>(null);
  /** open the choices under the field's pill (a second press on the same field closes them) */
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
      <TranscribeStatus line={line} />
      <div className="py-tx-actions">
        <span className="chip-info" title={connected ? "The video (or Audio card) wired into this card" : "Connect a video or an Audio card"}>
          {sourceChip(connected)}
        </span>
        <span className="grow" />
        {busy && status.cancellable && (
          <button className="py-tx-cancel nodrag" title="Cancel this transcription" onClick={() => void run("run.cancel", status.runId ? { runId: status.runId } : { nodeId: id })}>
            Cancel
          </button>
        )}
        <button className="py-tx-run nodrag" title={connected ? "Transcribe on this computer (the Python worker)" : "Connect a video or an Audio card first"} disabled={busy || !connected} onClick={() => void run("gen.run", { genId: id })}>
          Run
        </button>
      </div>
      <div className="gen-bar nodrag py-tx-bar">
        <FieldButton field="model" title="The speech model — Parakeet is the default; Whisper large-v3 for languages it does not know" value={f.model} options={WHISPER_MODELS} labels={MODEL_LABEL} short={MODEL_SHORT} strong disabled={busy} open={open} />
        <FieldButton field="language" title="The spoken language — Auto detects it" value={f.language} options={LANGUAGES} labels={LANGUAGE_LABEL} short={LANGUAGE_LABEL} disabled={busy} open={open} />
        <FieldButton field="separateVocals" title="Separate the vocals from the music before transcribing (Demucs) — the difference for songs" value={f.separateVocals} options={VOCALS} labels={VOCAL_LABEL} short={VOCAL_SHORT} disabled={busy} open={open} />
      </div>
    </div>
  );
}
