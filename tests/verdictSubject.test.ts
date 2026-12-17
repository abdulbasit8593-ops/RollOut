/**
 * A verdict keeps the file it checked (the final review's I4, FR-CHK-01): `check.run` takes any subject, so a verdict
 * filed under a take's id may be about another file. The verify runner writes the subject's path into every verdict
 * (`subjectPath`), and the production readers — the Storyboard's rows and chips, the take's chain — never let a check
 * of another file stand for the take: a hand-built subject can no longer turn the take's honest FAIL into a PASS.
 * A verdict also keeps the expectations it was judged against (`subjectExpect`), and stands for the take only while
 * they are what the plan expects of that take today (`subjectsFor`): forged expectations on the take's OWN file can
 * no longer turn its honest FAIL into a PASS either (NFR-HON-01).
 */
import { describe, expect, it } from "vitest";
import { KernelError } from "../src/kernel/protocol/errors";
import { PlanSchema, type CheckSubject, type Plan, type Take, type Verdict } from "../src/kernel/protocol/harness";
import type { RunHandle } from "../src/kernel/plugins/context";
import { runBatch } from "../src/plugins/verify/runner";
import { latestPlaybook } from "../src/plugins/production/playbooks";
import { buildRows } from "../src/plugins/production/ui/derive";
import { takeChain } from "../src/plugins/production/chain";
import { subjectsFor } from "../src/plugins/production/checksBridge";
import type { CheckIO } from "../src/plugins/verify/checks";

const pb = latestPlaybook("broll-voiceover")!;
const plan: Plan = PlanSchema.parse({
  schema: "plan/1",
  id: "plan_vs",
  projectId: "proj_vs",
  title: "Lamp ad",
  category: pb.category,
  playbook: { id: pb.id, version: pb.version, frozen: structuredClone(pb) },
  source: { kind: "new", at: 1 },
  script: { source: "brief.txt", firstLine: "A lamp.", confirmedAt: 2, sections: [{ id: "H1", label: "Hook 1", kind: "hook" }], lines: [{ id: "H1-L01", section: "H1", text: "A lamp." }] },
  slots: [{ id: "B-001", section: "H1", kind: "broll", order: 1, words: "A lamp.", idea: "a lamp", why: "", product: false, refs: [], prompts: { video: "The lamp turns on." }, models: {} }],
  gates: { brief: { state: "passed", at: 2 }, plan: { state: "passed", at: 3 } },
  createdAt: 1,
  updatedAt: 1,
});
const OWN = "C:/Users/me/AppData/Roaming/app/production/takes/take_v1.mp4";
const take: Take = { id: "take_v1", planId: plan.id, slotId: "B-001", part: "video", n: 1, kind: "video", status: "arrived", handle: { src: "blob", key: "take:take_v1" }, diskPath: OWN, settings: { seconds: 4 }, refsUsed: [], source: "provider", createdAt: 5 };
const verdict = (id: string, answer: Verdict["answer"], at: number, subjectPath?: string): Verdict => ({ id, planId: plan.id, takeId: take.id, checkId: "mediaShape", checkVersion: 1, answer, summary: `${answer} (${id})`, evidence: [], notCovered: [], measured: {}, at, ...(subjectPath !== undefined ? { subjectPath } : {}) });

const fakeRun = (): RunHandle =>
  ({ runId: "run_vs", signal: new AbortController().signal, finished: false, started: () => {}, progress: () => {}, done: () => {}, fail: () => {}, setUnresponsive: () => {} }) as unknown as RunHandle;

describe("a verdict keeps the file it checked", () => {
  it("FR-CHK-01: a verdict on a different file never replaces the take's own verdict", async () => {
    // the runner writes the subject's path into every verdict it stores
    const stored: Verdict[] = [];
    const subject = (path: string): CheckSubject => ({ planId: plan.id, takeId: take.id, slotId: "B-001", part: "video", kind: "video", path, expect: { seconds: 4, aspect: "9:16" } });
    const batch = runBatch(
      {
        start: fakeRun,
        getIO: async () => {
          throw new KernelError("WORKER_UNAVAILABLE", "no worker in the test");
        },
        putVerdicts: async (v) => void stored.push(...v),
        emit: () => {},
        warn: () => {},
      },
      [subject(OWN), subject("D:/elsewhere/a-good-clip.mp4")],
      ["mediaShape"],
    );
    await batch.done;
    expect(stored.map((v) => v.subjectPath)).toEqual([OWN, "D:/elsewhere/a-good-clip.mp4"]);

    // the take's own honest FAIL, then a LATER PASS on another file filed under the same take
    const honest = verdict("vd_own", "FAIL", 100, OWN);
    const forged = verdict("vd_other", "PASS", 200, "D:/elsewhere/a-good-clip.mp4");
    const verdicts = [honest, forged];

    // the Storyboard: the take's cell shows its own FAIL, and the row is flagged
    const row = buildRows(plan, [take], [], verdicts).flatMap((g) => g.rows).find((r) => r.id === "B-001")!;
    const cell = row.parts.find((p) => p.part === "video")!.takes[0]!;
    expect(cell.verdicts.map((v) => [v.id, v.answer])).toEqual([["vd_own", "FAIL"]]);
    expect(row.flags).toBe(1);

    // the take's chain: the check that ran is the FAIL
    const chain = takeChain({ plan, take, takes: [take], marks: [], verdicts, rules: [], checksKnown: ["startFrame", "mediaShape", "noSpeech"] });
    expect(chain.checksRan).toEqual([{ checkId: "mediaShape", answer: "FAIL", summary: "FAIL (vd_own)" }]);

    // the same file in another spelling is the take's own; a verdict stored before the field existed is read as before
    const sameFile = verdict("vd_same", "PASS", 300, OWN.replace(/\//g, "\\").toUpperCase());
    expect(buildRows(plan, [take], [], [honest, forged, sameFile]).flatMap((g) => g.rows)[0]!.parts.find((p) => p.part === "video")!.takes[0]!.verdicts.map((v) => v.id)).toEqual(["vd_same"]);
    const old = verdict("vd_old", "UNSURE", 400);
    expect(takeChain({ plan, take, takes: [take], marks: [], verdicts: [honest, forged, old], rules: [], checksKnown: ["mediaShape"] }).checksRan).toEqual([{ checkId: "mediaShape", answer: "UNSURE", summary: "UNSURE (vd_old)" }]);
    // a take with no copy on disk has no file of its own: every verdict that names a file is about another one
    const noDisk: Take = { ...take, diskPath: undefined };
    expect(buildRows(plan, [noDisk], [], [honest, forged]).flatMap((g) => g.rows)[0]!.parts.find((p) => p.part === "video")!.takes[0]!.verdicts).toEqual([]);
  });

  it("NFR-HON-01: a check run with forged expectations on the take's own file never replaces its verdict", async () => {
    // what the plan expects of the take today: the subject plan.runChecks sends
    const [own] = subjectsFor(plan, [take], []);
    expect(own).toMatchObject({ takeId: take.id, path: OWN, expect: { aspect: "9:16", seconds: 4 } });
    // the file is a landscape clip of 4 s: against the plan's 9:16 it FAILs
    const scan = { durationSec: 4, width: 1920, height: 1080, fps: 25, sampled: 12, black: [], frozen: [], meanLuma: 0.4, hasAudio: false };
    const io = { scanVideo: async () => scan } as unknown as CheckIO;
    const stored: Verdict[] = [];
    let at = 100;
    const deps = (getIO: () => Promise<CheckIO>) => ({ start: fakeRun, getIO, putVerdicts: async (v: Verdict[]) => void stored.push(...v), emit: () => {}, warn: () => {}, now: () => at++ });
    await runBatch(deps(async () => io), [own!], ["mediaShape"]).done;

    // an agent hands check.run the take's OWN path with forged expectations: a landscape aspect (PASS), no length (UNSURE),
    // and a run that cannot read the file (NOT_CHECKED) — each newer than the honest FAIL
    const forged = (expect: CheckSubject["expect"]): CheckSubject => ({ ...own!, expect });
    await runBatch(deps(async () => io), [forged({ ...own!.expect, aspect: "16:9" }), forged({ aspect: "16:9" })], ["mediaShape"]).done;
    await runBatch(
      deps(async () => {
        throw new KernelError("WORKER_UNAVAILABLE", "no worker in the test");
      }),
      [forged({ ...own!.expect, seconds: 99 })],
      ["mediaShape"],
    ).done;
    expect(stored.map((v) => v.answer)).toEqual(["FAIL", "PASS", "UNSURE", "NOT_CHECKED"]);
    // every verdict keeps the file AND the expectations it was judged against
    expect(stored.map((v) => v.subjectPath)).toEqual([OWN, OWN, OWN, OWN]);
    expect(stored.map((v) => v.subjectExpect)).toEqual([own!.expect, { ...own!.expect, aspect: "16:9" }, { aspect: "16:9" }, { ...own!.expect, seconds: 99 }]);

    // the Storyboard: the take's cell shows its honest FAIL, and the row is flagged
    const cellOf = (verdicts: Verdict[]) => buildRows(plan, [take], [], verdicts).flatMap((g) => g.rows).find((r) => r.id === "B-001")!;
    const row = cellOf(stored);
    expect(row.parts.find((p) => p.part === "video")!.takes[0]!.verdicts.map((v) => [v.id, v.answer])).toEqual([[stored[0]!.id, "FAIL"]]);
    expect(row.flags).toBe(1);
    // the take's chain (and so plan.takeChain): the check that ran is the FAIL
    expect(takeChain({ plan, take, takes: [take], marks: [], verdicts: stored, rules: [], checksKnown: ["mediaShape"] }).checksRan).toEqual([{ checkId: "mediaShape", answer: "FAIL", summary: stored[0]!.summary }]);
    // the forged verdicts stay stored (nothing is deleted); an honest re-run is the newest verdict that stands
    expect(stored).toHaveLength(4);
    await runBatch(deps(async () => ({ scanVideo: async () => ({ ...scan, width: 1080, height: 1920 }) }) as unknown as CheckIO), [own!], ["mediaShape"]).done;
    expect(cellOf(stored).parts.find((p) => p.part === "video")!.takes[0]!.verdicts.map((v) => [v.id, v.answer])).toEqual([[stored[4]!.id, "PASS"]]);
  });
});
