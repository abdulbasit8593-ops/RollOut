/**
 * Which verdicts speak for a take (pure). A verdict names the file it checked (`subjectPath`, written by the verify
 * runner from the check subject's `path`); `check.run` takes any subject an agent hands it, so a verdict filed under a
 * take's id may be about ANOTHER file. Such a verdict never stands for the take — not in the Storyboard's chips, not
 * in the take's chain: a check of a different file must never turn the take's own FAIL into a PASS. A verdict with no
 * `subjectPath` (stored before the field existed) is read as before.
 */
import type { Take, Verdict } from "../../kernel/protocol/harness";

/** a path in one spelling: forward slashes, lower case (the desktop app runs on Windows), no trailing slash */
const norm = (p: string): string => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** true when the verdict is about this take's own file (or does not say which file it checked) */
export function verdictOfTake(v: Verdict, take: Pick<Take, "diskPath"> | undefined): boolean {
  if (v.subjectPath === undefined) return true;
  return take?.diskPath !== undefined && norm(v.subjectPath) === norm(take.diskPath);
}
