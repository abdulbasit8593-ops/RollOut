/**
 * The check.* commands (namespace `check`): list the checks with their
 * measured accuracy, run them on subjects (ONE run per call), read verdicts
 * and known examples, make known-bad examples (seed), store examples a
 * caller built, and calibrate a check on its examples.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { CHECK_ANSWERS, CheckSubjectSchema, VerdictSchema, pageOf, pageSchema, type CheckAnswer, type CheckSubject } from "../../kernel/protocol/harness";
import { newId } from "../../kernel/protocol/ids";
import { CHECKS, checkById } from "./checks";
import type { CheckIO } from "./checks";
import { scoreCalibration } from "./calibrate";
import { CalibrationSchema, CheckInfoSchema, EXAMPLE_KINDS, ExampleSchema, type CheckInfo, type Example } from "./model";
import type { VerifyRepo } from "./repo";
import { CHECK_LANE, judge, runBatch } from "./runner";

export const SEED_FAULTS = ["black", "freeze", "cut", "wrongStart"] as const;

export interface CheckCommands {
  /** resolves when every batch and calibration started so far has finished (tests, shutdown) */
  settled(): Promise<void>;
}

export function registerCheckCommands(ctx: PluginContext, repo: VerifyRepo, getIO: () => Promise<CheckIO>): CheckCommands {
  const inflight = new Set<Promise<unknown>>();
  const track = <T>(p: Promise<T>): Promise<T> => {
    inflight.add(p);
    void p.finally(() => inflight.delete(p)).catch(() => undefined);
    return p;
  };
  const defOf = (id: string) => {
    const d = checkById(id);
    if (!d) throw new KernelError("NOT_FOUND", `No check "${id}".`, `check.list lists the checks: ${CHECKS.map((c) => c.id).join(", ")}.`);
    return d;
  };

  ctx.commands.register(
    {
      name: "check.list",
      title: "List the checks",
      description: "Every check with its version, what it applies to, what it does not look at, and its measured accuracy from the latest calibration (absent = never measured).",
      params: z.object({}),
      result: z.object({ checks: z.array(CheckInfoSchema) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async () => {
      let cals: Awaited<ReturnType<VerifyRepo["calibrations"]>> = [];
      try {
        cals = await repo.calibrations();
      } catch {
        /* no store here: the list still answers, without accuracy */
      }
      const checks: CheckInfo[] = CHECKS.map((c) => {
        const mine = cals.filter((k) => k.checkId === c.id);
        const latest = mine.filter((k) => k.complete).at(-1);
        const attempt = mine.at(-1);
        return { id: c.id, version: c.version, title: c.title, appliesTo: c.appliesDescription, notCovered: [...c.notCovered], ...(latest ? { accuracy: latest } : {}), ...(attempt && !attempt.complete ? { lastAttempt: attempt } : {}) };
      });
      return { checks };
    },
  );

  ctx.commands.register(
    {
      name: "check.run",
      risk: "change",
      title: "Run checks on takes",
      description: "Run the checks that apply on the given subjects (a take with a disk path and what is expected of it). ONE run for the whole call; every (subject × check) gets a verdict — PASS, FAIL, UNSURE or NOT_CHECKED (the worker was missing, the check timed out, the file is gone). Answers at once with the run id and how many verdicts are queued; read them with check.verdicts.",
      params: z.object({
        subjects: z.array(CheckSubjectSchema).min(1).describe("the takes to check, each with its disk path and expectations"),
        checks: z.array(z.string()).optional().describe("only these check ids (check.list); default every check that applies"),
      }),
      result: z.object({ runId: z.string().describe("the run that is checking (Processes shows it)"), queued: z.number().int().describe("how many verdicts will be made") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ subjects, checks }) => {
      for (const id of checks ?? []) defOf(id);
      const b = runBatch(
        {
          start: (label) => ctx.runs.start("check.run", label, { lane: CHECK_LANE, verb: "Checking" }),
          getIO,
          putVerdicts: (v) => repo.putVerdicts(v),
          emit: (n, p) => ctx.events.emit(n, p),
          warn: (t, d) => ctx.log.warn(t, d),
        },
        subjects,
        checks,
      );
      void track(b.done);
      return { runId: b.runId, queued: b.queued };
    },
  );

  ctx.commands.register(
    {
      name: "check.verdicts",
      title: "Read verdicts",
      description: "The verdicts of real takes, oldest first, as a page (total, returned and next say what is left). Filter by plan and / or take ids.",
      params: z.object({
        planId: z.string().optional().describe("only verdicts of this plan"),
        takeIds: z.array(z.string()).optional().describe("only verdicts of these takes"),
        offset: z.number().int().min(0).optional().describe("the first verdict of the page (default 0)"),
        limit: z.number().int().min(1).max(500).optional().describe("verdicts per page (default 100, at most 500)"),
      }),
      result: pageSchema(VerdictSchema),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ planId, takeIds, offset, limit }) => {
      const set = takeIds ? new Set(takeIds) : null;
      const all = (await repo.verdicts()).filter((v) => (!planId || v.planId === planId) && (!set || set.has(v.takeId)));
      return pageOf(all, offset, limit);
    },
  );

  ctx.commands.register(
    {
      name: "check.examples",
      title: "List known examples",
      description: "The known examples the checks are tested on (good ones a person approved, bad ones with a planted or flagged fault), all of them, optionally of one check.",
      params: z.object({ checkId: z.string().optional().describe("only the examples of this check id") }),
      result: z.object({ examples: z.array(ExampleSchema), total: z.number().int().describe("how many examples this answer lists — all of them") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    async ({ checkId }) => {
      const examples = (await repo.examples()).filter((e) => !checkId || e.checkId === checkId);
      return { examples, total: examples.length };
    },
  );

  ctx.commands.register(
    {
      name: "check.seed",
      risk: "change",
      title: "Seed known examples",
      description: "From approved takes, make known examples: for every check that applies, a good example expecting PASS; and bad copies with a planted fault (black, freeze, cut — made by the worker, mediaShape must FAIL them; wrongStart — the clip paired with another subject's start frame, startFrame must FAIL it). Needs the worker for the planted faults. Answers how many examples were created.",
      params: z.object({
        subjects: z.array(CheckSubjectSchema).min(1).describe("normally approved takes, with their disk paths and expectations"),
        faults: z.array(z.enum(SEED_FAULTS)).optional().describe("which bad copies to make (default all four; cut needs expect.seconds, wrongStart needs two subjects with different start frames)"),
      }),
      result: z.object({ created: z.number().int().describe("how many examples were stored") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ subjects, faults }) => {
      const want = faults ?? [...SEED_FAULTS];
      const made: Example[] = [];
      const at = Date.now();
      const example = (o: Omit<Example, "id" | "createdAt">, id = newId("example")): Example => ({ id, createdAt: at, ...o });
      for (const s of subjects) {
        for (const def of CHECKS.filter((c) => c.appliesTo(s))) made.push(example({ checkId: def.id, kind: "approved", expected: "PASS", subject: s, sourceTakeId: s.takeId, note: "an approved take" }));
      }
      const needsIO = want.some((f) => f !== "wrongStart") && subjects.some((s) => s.kind === "video");
      const io = needsIO ? await getIO() : null;
      for (const s of subjects) {
        for (const f of want) {
          if (f === "wrongStart") {
            if (!checkById("startFrame")!.appliesTo(s)) continue;
            const other = subjects.find((o) => o !== s && o.expect.startFramePath && o.expect.startFramePath !== s.expect.startFramePath);
            if (!other) continue;
            made.push(example({ checkId: "startFrame", kind: "seeded", expected: "FAIL", subject: { ...s, takeId: `${s.takeId}~wrongStart`, expect: { ...s.expect, startFramePath: other.expect.startFramePath } }, sourceTakeId: s.takeId, note: "paired with another clip's start frame" }));
            continue;
          }
          if (s.kind !== "video" || !io) continue;
          if (f === "cut" && s.expect.seconds === undefined) continue;
          const id = newId("example");
          const out = `${io.examplesDir()}/${id}.mp4`;
          const lenSec = f === "cut" ? Math.max(1, Math.round(s.expect.seconds! * 4) / 10) : undefined;
          await io.seedFault({ path: s.path, out, fault: f, ...(lenSec ? { lenSec } : {}) });
          made.push(example({ checkId: "mediaShape", kind: "seeded", expected: "FAIL", subject: { ...s, takeId: `${s.takeId}~${f}`, path: out }, sourceTakeId: s.takeId, note: `a ${f} fault planted by the worker` }, id));
        }
      }
      await repo.putExamples(made);
      return { created: made.length };
    },
  );

  ctx.commands.register(
    {
      name: "check.addExamples",
      risk: "change",
      title: "Add known examples",
      description: "Store known examples a caller built (for instance a clip a kit flagged as bad, expecting FAIL). Each names the check, the answer it should give, the kind and the subject.",
      params: z.object({
        examples: z
          .array(
            z.object({
              subject: CheckSubjectSchema.describe("the take (disk path and expectations) the check is tested on"),
              checkId: z.string().describe("the check id (check.list)"),
              expected: z.enum(CHECK_ANSWERS).describe("the answer the check should give"),
              kind: z.enum(EXAMPLE_KINDS).describe("seeded, flagged (a fault an imported kit marked) or approved"),
              note: z.string().optional().describe("why this example is good or bad"),
            }),
          )
          .min(1)
          .describe("the examples to store"),
      }),
      result: z.object({ created: z.number().int().describe("how many examples were stored") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ examples }) => {
      for (const e of examples) defOf(e.checkId);
      const at = Date.now();
      await repo.putExamples(examples.map((e) => ({ id: newId("example"), createdAt: at, checkId: e.checkId, kind: e.kind, expected: e.expected, subject: e.subject, ...(e.note ? { note: e.note } : {}), sourceTakeId: e.subject.takeId })));
      return { created: examples.length };
    },
  );

  ctx.commands.register(
    {
      name: "check.calibrate",
      risk: "change",
      title: "Calibrate a check",
      description: "Run one check on all its known examples (ONE run) and store how many good and bad examples it got right, how many it was unsure of or could not check, and which bad examples it let through. check.list then shows this as the check's accuracy. Answers at once with the run id.",
      params: z.object({ checkId: z.string().describe("the check id (check.list)") }),
      result: z.object({ runId: z.string().describe("the run that is calibrating") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ checkId }) => {
      const def = defOf(checkId);
      const examples = (await repo.examples()).filter((e) => e.checkId === checkId);
      const run = ctx.runs.start("check.calibrate", `Calibrating ${def.title}`, { lane: CHECK_LANE, verb: "Calibrating" });
      void track(
        (async () => {
          try {
            const answers = new Map<string, CheckAnswer>();
            let firstWhy: string | undefined;
            if (examples.length) run.started();
            for (let i = 0; i < examples.length; i++) {
              run.progress(Math.round((i / examples.length) * 100), `${def.id} · example ${i + 1} of ${examples.length}`);
              const body = await judge(def, examples[i].subject as CheckSubject, getIO, { signal: run.signal });
              answers.set(examples[i].id, body.answer);
              if (body.answer === "NOT_CHECKED" && !firstWhy) firstWhy = body.summary;
            }
            const score = scoreCalibration({ checkId, version: def.version, at: Date.now(), examples, answers });
            const real = [...answers.values()].filter((a) => a !== "NOT_CHECKED").length;
            const cancelled = run.signal.aborted;
            const reason = cancelled ? "the run was cancelled" : examples.length === 0 ? "no known examples" : real === 0 ? firstWhy ?? "no example could be checked" : undefined;
            const complete = !cancelled && real > 0;
            await repo.putCalibration(CalibrationSchema.parse({ id: newId("calibration"), ...score, complete, ...(reason && !complete ? { reason } : {}) }));
            run.started();
            run.done();
          } catch (e) {
            ctx.log.warn("a calibration could not be stored", e instanceof Error ? e.message : String(e));
            run.fail(e);
          }
        })(),
      );
      return { runId: run.runId };
    },
  );

  return { settled: async () => void (await Promise.allSettled([...inflight])) };
}
