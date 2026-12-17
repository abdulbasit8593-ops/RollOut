/**
 * The runner: judges subjects with checks. `judge` runs ONE check and can
 * never throw and never answer PASS for a check that did not run (FR-CHK-02):
 * a throw, a timeout, a cancel, a missing file or a missing worker becomes a
 * NOT_CHECKED verdict whose summary names the reason. `runBatch` is ONE run
 * (Processes shows one row) over every (subject × applicable check), in
 * order, storing each verdict and announcing it.
 */
import { KernelError } from "../../kernel/protocol/errors";
import type { CheckSubject, Verdict } from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import type { RunHandle } from "../../kernel/plugins/context";
import { CHECKS, checkById } from "./checks";
import type { CheckBody, CheckDef, CheckIO } from "./checks";

export const CHECK_LANE = "worker:python-worker";
export const DEFAULT_TIMEOUT_MS = 60_000;
export const CHECK_VERDICT = "check.verdict";

export function reasonOf(e: unknown): string {
  if (e instanceof KernelError && e.code === "WORKER_UNAVAILABLE") return "the worker is not running";
  const m = e instanceof Error ? e.message : String(e);
  if (/no such file|not found|enoent|does not exist|cannot find|could not open|unable to open/i.test(m)) return "the file is missing";
  return m || "the check failed";
}

const notChecked = (def: CheckDef, reason: string): CheckBody => ({
  answer: "NOT_CHECKED",
  summary: `Not checked: ${reason}.`,
  evidence: [{ label: "why", value: reason }],
  notCovered: ["everything: this check did not run", ...def.notCovered],
  measured: Object.assign({}),
});

export interface JudgeOpts {
  /** the run's signal (a cancel) */
  signal?: AbortSignal;
  /** the clock, injected for tests */
  timeoutMs?: number;
}

/** Runs one check; never throws. Every failure is a NOT_CHECKED body with its reason. */
export async function judge(def: CheckDef, subject: CheckSubject, getIO: () => Promise<CheckIO>, o: JudgeOpts = {}): Promise<CheckBody> {
  const timeoutMs = o.timeoutMs ?? def.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (o.signal?.aborted) return notChecked(def, "the run was cancelled");
  const ac = new AbortController();
  let why: "timeout" | "cancel" | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    const fire = (w: "timeout" | "cancel") => {
      if (why) return;
      why = w;
      ac.abort();
      reject(new Error(w));
    };
    timer = setTimeout(() => fire("timeout"), timeoutMs);
    onAbort = () => fire("cancel");
    o.signal?.addEventListener("abort", onAbort, { once: true });
  });
  stop.catch(() => undefined);
  try {
    const io = await getIO();
    // the race answers even when an IO ignores its signal
    const body = await Promise.race([def.run(subject, io, ac.signal), stop]);
    return body;
  } catch (e) {
    if (why === "timeout") return notChecked(def, `timed out after ${Math.round(timeoutMs / 1000)} s`);
    if (why === "cancel") return notChecked(def, "the run was cancelled");
    return notChecked(def, reasonOf(e));
  } finally {
    clearTimeout(timer);
    if (onAbort) o.signal?.removeEventListener("abort", onAbort);
  }
}

export interface BatchDeps {
  start(label: string): RunHandle;
  getIO(): Promise<CheckIO>;
  putVerdicts(v: Verdict[]): Promise<void>;
  emit(name: string, payload: unknown): void;
  warn(text: string, detail?: string): void;
  now?(): number;
}

/** the (subject, check) pairs a batch will run, in order */
export function pairsFor(subjects: CheckSubject[], only?: string[]): { subject: CheckSubject; def: CheckDef }[] {
  const defs = only?.length ? only.map((id) => checkById(id)).filter((d): d is CheckDef => !!d) : [...CHECKS];
  return subjects.flatMap((subject) => defs.filter((d) => d.appliesTo(subject)).map((def) => ({ subject, def })));
}

/** Starts ONE run and returns at once; `done` settles when every verdict is stored. */
export function runBatch(deps: BatchDeps, subjects: CheckSubject[], only?: string[]): { runId: string; queued: number; done: Promise<Verdict[]> } {
  const pairs = pairsFor(subjects, only);
  const run = deps.start(`Checking ${subjects.length} take${subjects.length === 1 ? "" : "s"}`);
  const now = deps.now ?? Date.now;
  const done = (async () => {
    const out: Verdict[] = [];
    try {
      for (let i = 0; i < pairs.length; i++) {
        const { subject, def } = pairs[i];
        if (i === 0) run.started();
        run.progress(Math.round((i / pairs.length) * 100), `${def.id} · ${subject.takeId}`);
        const body = await judge(def, subject, deps.getIO, { signal: run.signal });
        // the verdict keeps the file it checked and what it judged against: a reader never lets a check of another file,
        // or one judged against other expectations than the plan's, stand for the take
        const verdict: Verdict = { id: newId("verdict"), planId: subject.planId, takeId: subject.takeId, checkId: def.id, checkVersion: def.version, ...body, at: now(), runId: run.runId, subjectPath: subject.path, subjectExpect: { ...subject.expect } };
        await deps.putVerdicts([verdict]);
        out.push(verdict);
        try {
          deps.emit(CHECK_VERDICT, { planId: verdict.planId, takeId: verdict.takeId, checkId: verdict.checkId, answer: verdict.answer });
        } catch {
          /* the plugin is going away — the verdict is stored */
        }
      }
      run.started();
      run.done();
    } catch (e) {
      deps.warn("a check batch could not store its verdicts", e instanceof Error ? e.message : String(e));
      run.fail(e);
    }
    return out;
  })();
  return { runId: run.runId, queued: pairs.length, done };
}
