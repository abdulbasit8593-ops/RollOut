/** noSpeech: nobody speaks in a silent b-roll (FR-CHK-06). */
import type { TranscribedWord } from "../../../worker/pythonJobs";
import type { CheckBody, CheckDef } from "./types";

/** a heard word counts as speech from this probability up (a word with no probability counts) */
export const MIN_WORD_PROB = 0.5;
const NOT_COVERED = ["music and sound effects", "speech under 0.5 s"];

export function judgeNoSpeech(words: TranscribedWord[]): CheckBody {
  const sure = words.filter((w) => w.prob === undefined || w.prob >= MIN_WORD_PROB);
  const answer = sure.length >= 2 ? "FAIL" : words.length === 0 ? "PASS" : "UNSURE";
  const heard = words.map((w) => `${w.text} (${w.start.toFixed(1)} s)`).join(" ");
  const summary =
    answer === "FAIL" ? `Somebody speaks in a silent clip: "${sure.map((w) => w.text).join(" ")}".`
    : answer === "PASS" ? "No speech was heard."
    : `Something that may be speech was heard (${words.length} word${words.length === 1 ? "" : "s"}, not enough to be sure): "${words.map((w) => w.text).join(" ")}".`;
  return {
    answer,
    summary,
    evidence: [{ label: "words heard", value: heard || "none" }, ...words.map((w) => ({ label: `${w.start.toFixed(2)}–${w.end.toFixed(2)} s`, value: w.prob === undefined ? w.text : `${w.text} (${w.prob.toFixed(2)})` }))],
    notCovered: NOT_COVERED,
    measured: Object.assign({}, { words: words.length, confidentWords: sure.length }),
  };
}

export const noSpeech: CheckDef = {
  id: "noSpeech",
  version: 1,
  title: "Nobody speaks",
  appliesDescription: "a video take that must be silent",
  appliesTo: (s) => s.kind === "video" && s.expect.silent === true,
  notCovered: NOT_COVERED,
  timeoutMs: 300_000,
  async run(s, io, signal) {
    return judgeNoSpeech((await io.transcribeFile({ path: s.path }, { signal })).words);
  },
};
