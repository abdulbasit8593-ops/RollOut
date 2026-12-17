/** Calibration scoring (pure): how often a check was right on known good and known bad examples (FR-CHK-03). */
import type { CheckAnswer } from "../../kernel/protocol/harness";
import type { Calibration, Example } from "./model";

export function scoreCalibration(o: { checkId: string; version: number; at: number; examples: Example[]; answers: ReadonlyMap<string, CheckAnswer> }): Omit<Calibration, "id" | "complete" | "reason"> {
  const good = { right: 0, total: 0 };
  const bad = { right: 0, total: 0 };
  let unsure = 0, notChecked = 0;
  const letThrough: string[] = [];
  for (const ex of o.examples) {
    const got = o.answers.get(ex.id);
    if (got === undefined) continue;
    if (got === "UNSURE") unsure++;
    if (got === "NOT_CHECKED") notChecked++;
    if (ex.expected === "PASS") {
      good.total++;
      if (got === "PASS") good.right++;
    } else if (ex.expected === "FAIL") {
      bad.total++;
      if (got === "FAIL") bad.right++;
      if (got === "PASS") letThrough.push(ex.id);
    }
  }
  return { checkId: o.checkId, version: o.version, at: o.at, good, bad, unsure, notChecked, letThrough };
}
