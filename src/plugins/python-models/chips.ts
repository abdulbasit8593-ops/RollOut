/**
 * The python cards' header chips (the node standard: chips FUNCTIONS, named
 * by the manifests' `ui.header.chipsFn` and registered in activate() before
 * the node types — a JSON chip cannot say "3 words" or "1.5×").
 *
 *   py.audioChips       the Audio card: muted, its own speed, its own volume, the clip's length
 *   py.transcriptChips  the Word-timeline card: ONE chip — the language, the word count, "vocals" when Demucs ran
 *                       (one element: the card's still tier is budgeted)
 *
 * Pure: they read the node's data, nothing else.
 */
import type { Chip } from "../../kernel/protocol/nodeUi";
import type { NodeLike } from "../../kernel/registry/nodeTypes";
import { clipDuration, effectiveSpeed, type ClipEditData } from "../../media/editSchema";
import { formatDuration } from "../../utils/format";

export const AUDIO_CHIPS_ID = "py.audioChips";
export const TRANSCRIPT_CHIPS_ID = "py.transcriptChips";

type Data = Record<string, unknown>;

/** The Audio card's chips: muted, speed (when not 1×), volume (when not 100 %), the clip's length (pure). */
export function audioChips(node: NodeLike): readonly Chip[] {
  const d = (node.data ?? {}) as Data;
  const out: Chip[] = [];
  if (d.muted === true) out.push({ id: "muted", label: "muted", tone: "danger", title: "Muted (the Inspector's Audio section)" });
  const speed = effectiveSpeed(d as { speed?: number });
  if (speed !== 1) out.push({ id: "speed", label: `${Number(speed.toFixed(2))}×`, title: "Speed" });
  if (typeof d.volume === "number" && d.volume !== 1) out.push({ id: "volume", label: `${Math.round(d.volume * 100)}%`, tone: "muted", title: "Volume" });
  const dur = clipDuration(d as ClipEditData);
  const len = dur !== null ? formatDuration(dur) : "";
  if (len) out.push({ id: "duration", label: len });
  return out;
}

/** The Word-timeline card's one chip: "EN · 812 words · vocals" — the language, the word count, whether the vocals were separated first (pure). */
export function transcriptChips(node: NodeLike): readonly Chip[] {
  const d = (node.data ?? {}) as Data;
  const n = Array.isArray(d.words) ? d.words.length : 0;
  const lang = typeof d.language === "string" && d.language ? d.language.toUpperCase() : null;
  const vocals = d.vocalsSeparated === true;
  const label = [lang, `${n} ${n === 1 ? "word" : "words"}`, vocals ? "vocals" : null].filter(Boolean).join(" · ");
  const title = [lang ? "the spoken language" : null, "the words transcribed", vocals ? "the vocals were separated from the music first (Demucs)" : null].filter(Boolean).join(" · ");
  return [{ id: "words", label, title }];
}
