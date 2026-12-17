/** lineWords: the words said are the words of the line (FR-CHK-06). */
import type { TranscribedWord } from "../../../worker/pythonJobs";
import type { CheckBody, CheckDef } from "./types";
import { alignWords, normaliseWords } from "./words";

/** a spoken lead-in ("okay so") of up to this many words before the first script word is not an error */
export const MAX_LEAD_IN = 4;
const NONE: Record<string, unknown> = Object.freeze({});
const NOT_COVERED = ["how the words sound", "timing"];

export function judgeLineWords(script: string, words: TranscribedWord[]): CheckBody {
  const want = normaliseWords(script);
  const all = words.flatMap((w) => normaliseWords(w.text));
  if (want.length === 0) {
    return { answer: "UNSURE", summary: "The line has no words to compare with.", evidence: [], notCovered: NOT_COVERED, measured: NONE };
  }
  const first = all.findIndex((w, i) => i <= MAX_LEAD_IN && w === want[0]);
  const leadIn = first > 0 ? all.slice(0, first) : [];
  const heard = first > 0 ? all.slice(first) : all;
  const a = alignWords(want, heard);
  const wer = a.distance / want.length;
  const answer = a.distance === 0 ? "PASS" : a.missing.length > 0 ? "FAIL" : "UNSURE";
  const summary =
    answer === "PASS" ? `The take says the line${leadIn.length ? ` (after a lead-in: "${leadIn.join(" ")}")` : ""}.`
    : answer === "FAIL" ? `The take does not say the whole line. Missing: "${a.missing.join(" ")}".`
    : `The take says the whole line and adds words: "${a.extra.join(" ")}".`;
  return {
    answer,
    summary,
    evidence: [
      { label: "heard", value: all.join(" ") || "nothing" },
      { label: "lead-in dropped", value: leadIn.join(" ") || "none" },
      { label: "missing", value: a.missing.join(" ") || "none" },
      { label: "extra", value: a.extra.join(" ") || "none" },
      { label: "word error rate", value: wer.toFixed(3) },
    ],
    notCovered: NOT_COVERED,
    measured: Object.assign({}, { wer, missing: a.missing, extra: a.extra, leadIn }),
  };
}

export const lineWords: CheckDef = {
  id: "lineWords",
  version: 1,
  title: "Says the line's words",
  appliesDescription: "an avatar line take whose words are known",
  appliesTo: (s) => s.part === "line" && !!s.expect.words,
  notCovered: NOT_COVERED,
  timeoutMs: 300_000,
  async run(s, io, signal) {
    return judgeLineWords(s.expect.words!, (await io.transcribeFile({ path: s.path }, { signal })).words);
  },
};
