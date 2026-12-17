/**
 * Which verdicts speak for a take (pure). A verdict names the file it checked (`subjectPath`) and what it judged
 * against (`subjectExpect`), both written by the verify runner from the check subject; `check.run` takes any subject
 * an agent hands it, so a verdict filed under a take's id may be about ANOTHER file, or about the take's own file
 * judged against FORGED expectations (a landscape aspect, no length, no words). Such a verdict never stands for the
 * take — not in the Storyboard's rows and chips, not in the take's chain: only a check of the take's own copy, judged
 * against what the plan expects of that take TODAY (`subjectsFor`, the subject plan.runChecks sends), can turn the
 * take's FAIL into a PASS. An ignored verdict stays stored (nothing is deleted). A verdict is judged by the fields it
 * carries: one with no `subjectPath` (stored before either field existed) is read as before, and one with a path but
 * no `subjectExpect` (stored before that field existed) is judged by its path alone — the runner writes both now.
 */
import type { CheckSubject, Mark, Plan, Take, Verdict } from "../../kernel/protocol/harness";
import { subjectsFor } from "./checksBridge";

/** what a check is told to expect of a take */
export type TakeExpect = CheckSubject["expect"];

/** a path in one spelling: forward slashes, lower case (the desktop app runs on Windows), no trailing slash */
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** what the plan expects of each of its takes today — the `expect` plan.runChecks sends with it — by take id */
export function expectsOf(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): Map<string, TakeExpect> {
  return new Map(subjectsFor(plan, takes, marks).map((s) => [s.takeId, s.expect]));
}

/** the same expectations: every field either side defines is equal on both (the start frame's path in one spelling) */
function sameExpect(a: TakeExpect, b: TakeExpect): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof TakeExpect)[]);
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (x === undefined && y === undefined) continue;
    if (k === "startFramePath") {
      if (typeof x !== "string" || typeof y !== "string" || norm(x) !== norm(y)) return false;
    } else if (x !== y) return false;
  }
  return true;
}

/**
 * true when the verdict speaks for this take: it checked the take's own file (or does not say which file it checked)
 * AND judged it against `expected`, what the plan expects of the take today (`expectsOf`; undefined = the plan sends
 * this take to no check now, so no judged verdict stands for it)
 */
export function verdictOfTake(v: Verdict, take: Pick<Take, "diskPath"> | undefined, expected: TakeExpect | undefined): boolean {
  if (v.subjectPath === undefined) return true;
  if (take?.diskPath === undefined || norm(v.subjectPath) !== norm(take.diskPath)) return false;
  if (v.subjectExpect === undefined) return true;
  return expected !== undefined && sameExpect(v.subjectExpect, expected);
}
