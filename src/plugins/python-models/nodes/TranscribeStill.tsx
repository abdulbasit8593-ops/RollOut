/**
 * The Transcribe card's STILL body (the node standard S7), and the pure
 * pieces its live body (TranscribeLive.tsx) shares, so a still ↔ live swap
 * moves no letter. The card reads like a generator now:
 *
 *   the status block   ONE element: a headline ("Ready to transcribe",
 *                      "Transcribing · 42%", "Done · 812 words · en", "Failed"),
 *                      the longer words under it drawn from `data-sub` by CSS
 *                      (the worker's note, the failure's reason, what to do
 *                      next) and, while a run is live with a known percent, a
 *                      thin determinate track along its bottom (`--pct`) — it
 *                      moves only when the registry reports (never an infinite
 *                      animation)
 *   the settings bar   the box's bottom edge, full width, the generator's bar
 *                      pills: the model, the language, the vocals — short words
 *                      on the pill, the long description in the menu
 *   (live only)        the actions row between them: the source chip, Cancel
 *                      while a run is live, Run — a resting card has no button,
 *                      as a resting generator has none
 *
 * The status itself is the shell's: the header's pill (`ui.status.pill:
 * "always"`, verb "Transcribing") reads the run registry by node, else the
 * card's `lastRun` — a transcriber saved mid-run by an old build was
 * migrated to an interrupted lastRun (SCHEMA_VERSION 13), never a stale
 * "Running". The block under it says the same state in more words.
 *
 * Pure (tests/nodeStandard.still.test.ts): no store, no hook but useMemo;
 * six elements — the whole card is sixteen (the still budget).
 */
import type { CSSProperties } from "react";
import type { NodeRunView } from "../../../kernel/runs/nodeView";
import type { BodyProps } from "../../../canvas/shell/types";

/** the menu's words for each model (the long description) */
export const MODEL_LABEL: Readonly<Record<string, string>> = { auto: "Auto — Parakeet, Whisper for other languages", parakeet: "Parakeet v3 (NVIDIA) — fast, 25 languages", "large-v3": "Whisper large-v3 — any language", "large-v3-turbo": "Whisper large-v3-turbo — fast on a CPU", medium: "Whisper medium", small: "Whisper small", base: "Whisper base — fastest" };
/** the bar pill's words for each model (short) */
export const MODEL_SHORT: Readonly<Record<string, string>> = { auto: "Auto model", parakeet: "Parakeet", "large-v3": "Whisper large-v3", "large-v3-turbo": "Whisper turbo", medium: "Whisper medium", small: "Whisper small", base: "Whisper base" };
export const LANGUAGE_LABEL: Readonly<Record<string, string>> = { auto: "Auto-detect", en: "English", ur: "Urdu", hi: "Hindi", ar: "Arabic", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", tr: "Turkish", ru: "Russian", ja: "Japanese", ko: "Korean", zh: "Chinese" };
/** the menu's words for the vocals choice */
export const VOCAL_LABEL: Readonly<Record<string, string>> = { auto: "Auto — separate when Demucs is installed", on: "Separate first (songs)", off: "Keep the mix" };
/** the bar pill's words for the vocals choice */
export const VOCAL_SHORT: Readonly<Record<string, string>> = { auto: "Vocals: auto", on: "Vocals: separate", off: "Vocals: mix" };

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

export interface TranscribeStatusLine {
  /** the headline */
  title: string;
  /** the longer words under it */
  detail: string;
  tone: StatusLineTone;
  /** 0..100 while a run is live with a known percent (the determinate track) */
  pct?: number;
}

/** the status block's words, from the card's status view and whether a source is wired in (pure) */
export function transcribeStatusLine(v: NodeRunView, connected: boolean): TranscribeStatusLine {
  if (v.live) {
    if (v.status === "queued") return { title: "Waiting for the Python worker", detail: v.ahead ? `${v.ahead} ahead of it — it starts when they finish` : "It starts in a moment", tone: "busy" };
    const pct = typeof v.progress?.pct === "number" && Number.isFinite(v.progress.pct) ? Math.max(0, Math.min(100, Math.round(v.progress.pct))) : undefined;
    return { title: pct !== undefined ? `Transcribing · ${pct}%` : "Transcribing", detail: v.progress?.note || "working…", tone: "busy", ...(pct !== undefined ? { pct } : {}) };
  }
  switch (v.status) {
    case "done":
      return { title: v.note ? `Done · ${v.note}` : "Done", detail: "The Captions card is to the right — Run again to redo", tone: "ok" };
    case "failed":
      return { title: "Failed", detail: v.error ?? "The worker could not transcribe this.", tone: "danger" };
    case "interrupted":
      return { title: "Interrupted", detail: `${v.error ?? "The app closed before this finished."} Run again.`, tone: "warn" };
    case "cancelled":
      return { title: "Cancelled", detail: "Run again to start over", tone: "idle" };
    default:
      return connected ? { title: "Ready to transcribe", detail: "Press Run — every word gets the moment it was spoken", tone: "idle" } : { title: "Connect a video", detail: "Its Audio card appears between them; then press Run", tone: "idle" };
  }
}

/** the actions row's source chip text (pure) */
export const sourceChip = (connected: boolean): string => (connected ? "1 source" : "no source");

/** the status block, shared by both tiers: ONE element — the headline as its text, the detail in `data-sub` (CSS draws it), the track as `--pct` (pure) */
export function TranscribeStatus({ line }: { line: TranscribeStatusLine }) {
  return (
    <div className="py-tx-main" data-tone={line.tone} data-sub={line.detail} title={line.detail} {...(line.pct !== undefined ? { "data-pct": "", style: { "--pct": line.pct } as CSSProperties } : {})}>
      {line.title}
    </div>
  );
}

export function TranscribeStill({ data, facts, status }: BodyProps) {
  const f = transcribeFields(data);
  const line = transcribeStatusLine(status, facts.inputConnected);
  return (
    <div className="py-tx">
      <TranscribeStatus line={line} />
      <div className="gen-bar py-tx-bar">
        <span className="gen-pill strong has-chev">{MODEL_SHORT[f.model] ?? f.model}</span>
        <span className="gen-pill has-chev">{LANGUAGE_LABEL[f.language] ?? f.language}</span>
        <span className="gen-pill has-chev">{VOCAL_SHORT[f.separateVocals] ?? f.separateVocals}</span>
      </div>
    </div>
  );
}
