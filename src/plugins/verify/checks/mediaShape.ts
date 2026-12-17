/** mediaShape: a clip's length and pixel shape match the plan and it holds no black or frozen stretch (FR-CHK-11). */
import type { CheckSubject } from "../../../kernel/protocol/harness";
import type { ScanVideoResult } from "../../../kernel/protocol/worker";
import type { CheckBody, CheckDef } from "./types";

export const SHAPE = { lengthSlackSec: 0.5, lengthSlackRatio: 0.15, aspectSlack: 0.02 } as const;

const NOT_COVERED = ["sound", "what the picture shows"];

/** "9:16" → 0.5625; null when it does not read */
export function aspectRatioOf(aspect: string | undefined): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect ?? "");
  if (!m || Number(m[2]) === 0) return null;
  return Number(m[1]) / Number(m[2]);
}

const span = (r: { start: number; end: number }) => `${r.start.toFixed(2)}–${r.end.toFixed(2)} s`;

export function judgeMediaShape(scan: ScanVideoResult, expect: CheckSubject["expect"]): CheckBody {
  const faults: string[] = [];
  const notCovered = [...NOT_COVERED];
  if (expect.seconds === undefined) notCovered.push("length not planned");
  else {
    const slack = Math.max(SHAPE.lengthSlackSec, SHAPE.lengthSlackRatio * expect.seconds);
    if (Math.abs(scan.durationSec - expect.seconds) > slack) {
      faults.push(`the length is ${scan.durationSec.toFixed(2)} s, the plan says ${expect.seconds} s`);
    }
  }
  const want = expect.width && expect.height ? expect.width / expect.height : aspectRatioOf(expect.aspect);
  const got = scan.height > 0 ? scan.width / scan.height : 0;
  if (want !== null && Math.abs(got - want) / want > SHAPE.aspectSlack) {
    faults.push(`the picture is ${scan.width}×${scan.height}, the plan says ${expect.width && expect.height ? `${expect.width}×${expect.height}` : expect.aspect}`);
  }
  if (scan.black.length) faults.push(`a black stretch (${scan.black.map(span).join(", ")})`);
  if (scan.frozen.length) faults.push(`a frozen stretch (${scan.frozen.map(span).join(", ")})`);
  if (want === null) notCovered.push("size not planned");

  const answer = faults.length ? "FAIL" : expect.seconds === undefined ? "UNSURE" : "PASS";
  const summary = faults.length
    ? `The clip is wrong: ${faults.join("; ")}.`
    : answer === "UNSURE"
      ? "The clip has no black or frozen stretch, but its length was not planned, so it was not judged."
      : "The clip has the planned length and shape, with no black or frozen stretch.";
  return {
    answer,
    summary,
    evidence: [
      { label: "length", value: `${scan.durationSec.toFixed(2)} s` },
      { label: "size", value: `${scan.width}×${scan.height} at ${scan.fps.toFixed(2)} fps` },
      { label: "black stretches", value: scan.black.length ? scan.black.map(span).join(", ") : "none" },
      { label: "frozen stretches", value: scan.frozen.length ? scan.frozen.map(span).join(", ") : "none" },
    ],
    notCovered,
    measured: Object.assign({}, { durationSec: scan.durationSec, width: scan.width, height: scan.height, fps: scan.fps, black: scan.black, frozen: scan.frozen, sampled: scan.sampled }),
  };
}

export const mediaShape: CheckDef = {
  id: "mediaShape",
  version: 1,
  title: "Length, size, no black or frozen stretch",
  appliesDescription: "every video take",
  appliesTo: (s) => s.kind === "video",
  notCovered: NOT_COVERED,
  async run(s, io, signal) {
    return judgeMediaShape(await io.scanVideo({ path: s.path }, { signal }), s.expect);
  },
};
