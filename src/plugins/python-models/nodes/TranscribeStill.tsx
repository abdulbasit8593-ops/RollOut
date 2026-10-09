/**
 * The Transcribe card's STILL body (the node standard S7), and the pure
 * pieces its live body (TranscribeLive.tsx) shares, so a still ↔ live swap
 * moves no letter: the same three rows (model / language / vocals) at the
 * live fields' height, the same status line, the same foot.
 *
 * The status itself is the shell's: the header's pill (`ui.status.pill:
 * "always"`, verb "Transcribing") reads the run registry by node, else the
 * card's `lastRun` — a transcriber saved mid-run by an old build was
 * migrated to an interrupted lastRun (SCHEMA_VERSION 13), never a stale
 * "Running". The status line under the rows says the longer words: the
 * worker's progress note, the failure's reason, the done summary, or what to
 * do next.
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook but useMemo;
 * six elements (a row's label is its `data-label`, drawn by CSS).
 */
import type { NodeRunView } from "../../../kernel/runs/nodeView";
import type { BodyProps } from "../../../canvas/shell/types";

export const MODEL_LABEL: Readonly<Record<string, string>> = { auto: "Auto — Parakeet, Whisper for other languages", parakeet: "Parakeet v3 (NVIDIA) — fast, 25 languages", "large-v3": "Whisper large-v3 — any language", "large-v3-turbo": "Whisper large-v3-turbo — fast on a CPU", medium: "Whisper medium", small: "Whisper small", base: "Whisper base — fastest" };
export const LANGUAGE_LABEL: Readonly<Record<string, string>> = { auto: "Auto-detect", en: "English", ur: "Urdu", hi: "Hindi", ar: "Arabic", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", tr: "Turkish", ru: "Russian", ja: "Japanese", ko: "Korean", zh: "Chinese" };
export const VOCAL_LABEL: Readonly<Record<string, string>> = { auto: "Auto — separate when Demucs is installed", on: "Separate first (songs)", off: "Keep the mix" };

export interface TranscribeFields {
  model: string;
  language: string;
  separateVocals: string;
}

/** the card's three settings, "auto" when unset (pure) */
export function transcribeFields(d: Readonly<Record<string, unknown>>): TranscribeFields {
  const pick = (v: unknown) => (typeof v === "string" && v ? v : "auto");
  return { model: pick(d.model), language: pick(d.language), separateVocals: pick(d.separateVocals) };
}

export type StatusLineTone = "idle" | "busy" | "ok" | "warn" | "danger";

/** the words under the rows, from the card's status view and whether a source is wired in (pure) */
export function transcribeStatusLine(v: NodeRunView, connected: boolean): { text: string; tone: StatusLineTone } {
  if (v.live) {
    if (v.status === "queued") return { text: v.ahead ? `Waiting for the Python worker (${v.ahead} ahead)` : "Waiting for the Python worker", tone: "busy" };
    return { text: v.progress?.note || "working…", tone: "busy" };
  }
  switch (v.status) {
    case "done":
      return { text: `${v.note ? `${v.note} — ` : ""}Run again to redo`, tone: "ok" };
    case "failed":
      return { text: v.error ?? "failed", tone: "danger" };
    case "interrupted":
      return { text: `${v.error ?? "Interrupted."} Run again.`, tone: "warn" };
    case "cancelled":
      return { text: "Cancelled — Run again to start over", tone: "idle" };
    default:
      return { text: connected ? "Ready — press Run" : "Connect a video; its Audio card appears", tone: "idle" };
  }
}

/** the foot's source chip text (pure) */
export const sourceChip = (connected: boolean): string => (connected ? "1 source" : "no source");

export function TranscribeStill({ data, facts, status }: BodyProps) {
  const f = transcribeFields(data);
  const connected = facts.inputConnected;
  const line = transcribeStatusLine(status, connected);
  return (
    <div className="py-tx">
      <div className="py-tx-row" data-label="Model">
        {MODEL_LABEL[f.model] ?? f.model}
      </div>
      <div className="py-tx-row" data-label="Language">
        {LANGUAGE_LABEL[f.language] ?? f.language}
      </div>
      <div className="py-tx-row" data-label="Vocals">
        {VOCAL_LABEL[f.separateVocals] ?? f.separateVocals}
      </div>
      <div className="py-tx-status" data-tone={line.tone}>
        {line.text}
      </div>
      <div className="py-tx-foot" data-source={sourceChip(connected)}>
        <span className={`py-tx-run${status.live || !connected ? " is-off" : ""}`}>Run</span>
      </div>
    </div>
  );
}
