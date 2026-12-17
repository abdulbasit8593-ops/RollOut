/** startFrame: the clip's first frame is the frame a person approved (FR-CHK-05). */
import type { CheckSubject } from "../../../kernel/protocol/harness";
import type { CheckBody, CheckDef } from "./types";
import { safeName } from "./types";

/** the thresholds are parameters, measured by calibration (check.calibrate), not truths */
export const START_FRAME = { passDiff: 0.06, passHamming: 10, failDiff: 0.15, failHamming: 20 } as const;

export function judgeStartFrame(diff: number, hamming: number): "PASS" | "FAIL" | "UNSURE" {
  if (diff >= START_FRAME.failDiff || hamming >= START_FRAME.failHamming) return "FAIL";
  if (diff <= START_FRAME.passDiff && hamming <= START_FRAME.passHamming) return "PASS";
  return "UNSURE";
}

const NOT_COVERED = ["colour and motion after the first frame"];

export const startFrame: CheckDef = {
  id: "startFrame",
  version: 1,
  title: "Starts on the approved frame",
  appliesDescription: "a video or line take whose approved start frame is known",
  appliesTo: (s: CheckSubject) => s.kind === "video" && (s.part === "video" || s.part === "line") && !!s.expect.startFramePath,
  notCovered: NOT_COVERED,
  async run(s, io, signal): Promise<CheckBody> {
    const out = `${io.evidenceDir()}/${safeName(s.takeId)}-startFrame.jpg`;
    const r = await io.compareImages({ a: s.path, aAtSec: 0, b: s.expect.startFramePath!, bAtSec: 0, out }, { signal });
    const answer = judgeStartFrame(r.diff, r.hamming);
    const summary =
      answer === "PASS" ? "The clip's first frame matches the approved start frame."
      : answer === "FAIL" ? "The clip's first frame is not the approved start frame."
      : "The clip's first frame is close to the approved start frame but not the same — a person should look.";
    return {
      answer,
      summary: `${summary} (difference ${r.diff.toFixed(3)}, hash distance ${r.hamming})`,
      evidence: [
        { label: "first frame beside the approved frame", path: r.out ?? out },
        { label: "difference", value: r.diff.toFixed(4) },
        { label: "hash distance (of 64)", value: String(r.hamming) },
      ],
      notCovered: NOT_COVERED,
      measured: Object.assign({}, { diff: r.diff, hamming: r.hamming }),
    };
  },
};
