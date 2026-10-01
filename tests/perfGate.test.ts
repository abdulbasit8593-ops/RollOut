/**
 * The canvas rebuild's perf gate (scripts/perf/): the pure judge (assert.mjs) and the
 * thresholds it reads. The bench itself needs a browser and is run by hand; what is
 * pinned here is that the judge is strict (a missing number fails, "nothing checked"
 * fails) and that every rule of thresholds.json reads a number baseline-v2 actually
 * recorded — so no later step meets a gate that can never be read.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateProfile, resolveProfile, type BenchRun, type Thresholds } from "../scripts/perf/assert.mjs";

const read = (rel: string) => JSON.parse(readFileSync(new URL(`../scripts/perf/${rel}`, import.meta.url), "utf8"));
const thresholds = read("thresholds.json") as Thresholds;
const baselineV2 = read("out/baseline-v2.json") as { runs: BenchRun[] };
const files = { "baseline-v2": baselineV2 };

const run = (mode: string, rows: BenchRun["summary"], sizes = [400]): BenchRun => ({ meta: { mode, sizes }, summary: rows });

describe("the judge (assert.mjs)", () => {
  it("absolute limits pass and fail; a missing scenario or metric FAILS", () => {
    const profile = { rules: [{ id: "pan", scenarios: ["a", "b", "c"], metric: "fps", min: 60 }] };
    const v = evaluateProfile(profile, run("m", [{ n: 400, scenario: "a", fps: 90 }, { n: 400, scenario: "b", fps: 30 }]));
    expect(v.results.map((r) => [r.scenario, r.pass])).toEqual([["a", true], ["b", false], ["c", false]]);
    expect(v.results[2].note).toMatch(/missing/);
    const noMetric = evaluateProfile({ rules: [{ id: "x", scenarios: ["a"], metric: "lagMs", max: 5 }] }, run("m", [{ n: 400, scenario: "a", fps: 90 }]));
    expect(noMetric.results[0].pass).toBe(false);
  });
  it("scenario-specific metrics are read from row.metrics", () => {
    const v = evaluateProfile({ rules: [{ id: "x", scenarios: ["j"], metric: "thumbsAfter20s", ratioOfMetric: "deletedThumbs", min: 1 }] }, run("m", [{ n: 400, scenario: "j", metrics: { thumbsAfter20s: 399, deletedThumbs: 400 } }]));
    expect(v.results[0].pass).toBe(false);
    expect(v.results[0].limit).toMatch(/>= 400/);
  });
  it("ratio rules: against another scenario of the run, and against a stored file of the same mode", () => {
    const rows = [{ n: 400, scenario: "a", fps: 100 }, { n: 400, scenario: "b", fps: 94 }];
    expect(evaluateProfile({ rules: [{ id: "r", scenarios: ["b"], metric: "fps", ratioOfScenario: "a", min: 0.95 }] }, run("m", rows)).results[0].pass).toBe(false);
    const stored = { runs: [run("m", [{ n: 400, scenario: "b", fps: 100 }]), run("other", [{ n: 400, scenario: "b", fps: 10 }])] };
    const v = evaluateProfile({ rules: [{ id: "r", scenarios: ["b"], metric: "fps", ratioOf: "base", min: 0.9 }] }, run("m", rows), { base: stored });
    expect(v.results[0].pass).toBe(true); // 94 >= 0.9 x 100 (mode "m", not "other")
    const none = evaluateProfile({ rules: [{ id: "r", scenarios: ["b"], metric: "fps", ratioOf: "base", min: 0.9 }] }, run("m", rows), {});
    expect(none.results[0].pass).toBe(false); // a reference that cannot be read fails
  });
  it("a profile that checks nothing fails: no rule for the mode, or none of its sizes measured", () => {
    const profile = { rules: [{ id: "x", modes: ["prod-headless-dpr1"], sizes: [400], scenarios: ["a"], metric: "fps", min: 1 }] };
    const wrongMode = evaluateProfile(profile, run("dev-headless-dpr1", [{ n: 400, scenario: "a", fps: 9 }]));
    expect(wrongMode.applied).toBe(0);
    expect(wrongMode.results.some((r) => !r.pass)).toBe(true);
    const wrongSize = evaluateProfile(profile, run("prod-headless-dpr1", [{ n: 100, scenario: "a", fps: 9 }], [100]));
    expect(wrongSize.results.some((r) => !r.pass && !r.skipped)).toBe(true);
  });
  it("an accepted exception passes only its own miss, inside its own limit and its `requires`", () => {
    const profile = {
      rules: [{ id: "open", scenarios: ["o", "p"], metric: "paintedMs", max: 350 }],
      exceptions: [{ id: "first", rule: "open", metric: "paintedMs", modes: ["m"], sizes: [100], scenarios: ["o"], max: 450, requires: [{ metric: "mountedMs", max: 100 }], why: "the first-ever open's GPU warm-up" }],
    };
    const rows = (painted: number, mounted: number) => [
      { n: 100, scenario: "o", metrics: { paintedMs: painted, mountedMs: mounted } },
      { n: 100, scenario: "p", metrics: { paintedMs: painted, mountedMs: mounted } },
    ];
    const v = evaluateProfile(profile, run("m", rows(408, 88), [100]));
    expect(v.results.map((r) => [r.scenario, r.pass, r.accepted ?? null])).toEqual([["o", true, "first"], ["p", false, null]]); // only the named scenario
    expect(evaluateProfile(profile, run("m", rows(460, 88), [100])).results[0].pass).toBe(false); // beyond the accepted limit
    expect(evaluateProfile(profile, run("m", rows(408, 140), [100])).results[0].pass).toBe(false); // the mount drifted: `requires` fails it
    expect(evaluateProfile(profile, run("other", rows(408, 88), [100])).results[0].pass).toBe(false); // another mode is not covered
    expect(evaluateProfile(profile, run("m", rows(300, 88), [100])).results[0].accepted).toBeUndefined(); // a pass needs no exception
  });
  it("an exception that names no rule / scenario of its profile, has no limit or no reason is refused", () => {
    const rule = { id: "r", scenarios: ["s"], metric: "fps", min: 55 };
    const t = (x: Record<string, unknown>): Thresholds => ({ profiles: { p: { rules: [rule], exceptions: [{ id: "x", rule: "r", metric: "fps", scenarios: ["s"], min: 25, why: "a reason long enough", ...x } as never] } } });
    expect(() => resolveProfile(t({}), "p")).not.toThrow();
    expect(() => resolveProfile(t({ rule: "nope" }), "p")).toThrow(/names no/);
    expect(() => resolveProfile(t({ scenarios: ["other"] }), "p")).toThrow(/scenario/);
    expect(() => resolveProfile(t({ min: undefined }), "p")).toThrow(/no accepted limit/);
    expect(() => resolveProfile(t({ why: "" }), "p")).toThrow(/reason/);
  });
  it("includes resolve (the included rules first); an include cycle is refused; an unknown profile throws", () => {
    const t: Thresholds = { profiles: { a: { rules: [{ id: "a1", scenarios: ["s"], metric: "fps", min: 1 }] }, b: { include: ["a"], rules: [{ id: "b1", scenarios: ["s"], metric: "fps", min: 1 }] }, c: { include: ["d"] }, d: { include: ["c"] } } };
    expect(resolveProfile(t, "b").rules.map((r) => r.id)).toEqual(["a1", "b1"]);
    expect(() => resolveProfile(t, "c")).toThrow(/cycle/);
    expect(() => resolveProfile(t, "nope")).toThrow(/no profile/);
  });
});

describe("thresholds.json against baseline-v2", () => {
  const names = Object.keys(thresholds.profiles);
  it("every profile resolves and every rule is well-formed", () => {
    expect(names).toEqual(expect.arrayContaining(["A", "R", "no-regress", "C1", "C2a", "C2b", "C3", "C5", "C7", "C8", "M3", "M8", "F2a", "F2b", "F3", "L1"]));
    for (const name of names) {
      for (const rule of resolveProfile(thresholds, name).rules) {
        expect(rule.id, name).toBeTruthy();
        expect(rule.scenarios.length, `${name}/${rule.id}`).toBeGreaterThan(0);
        expect(typeof rule.min === "number" || typeof rule.max === "number", `${name}/${rule.id} has a limit`).toBe(true);
        expect([rule.ratioOf, rule.ratioOfScenario, rule.ratioOfMetric].filter(Boolean).length, `${name}/${rule.id}: at most one ratio`).toBeLessThanOrEqual(1);
        if (rule.ratioOf) expect(rule.ratioOf).toBe("baseline-v2");
      }
    }
  });
  it("baseline-v2 holds the four gate modes at N = 100 and 400", () => {
    expect(baselineV2.runs.map((r) => r.meta.mode).sort()).toEqual(["dev-headless-dpr1", "prod-headless-dpr1", "prod-headless-dpr2", "prod-headless-dpr2-nogpu"]);
    for (const r of baselineV2.runs) expect(r.meta.sizes).toEqual([100, 400]);
  });
  it("every rule reads a number baseline-v2 recorded (no gate is unreadable), and every profile applies to some mode", () => {
    for (const name of names) {
      const profile = resolveProfile(thresholds, name);
      let applied = 0;
      for (const r of baselineV2.runs) {
        const v = evaluateProfile(profile, r, files);
        if (!v.applied) continue;
        applied++;
        const unreadable = v.results.filter((x) => !x.skipped && x.note);
        expect(unreadable.map((x) => `${name} ${r.meta.mode} N=${x.n} ${x.scenario} ${x.metric}: ${x.note}`)).toEqual([]);
      }
      expect(applied, `${name} applies to a recorded mode`).toBeGreaterThan(0);
    }
  });
  it("the gate bites: R fails on HEAD's baseline; no-regress passes against itself", () => {
    const prod1 = baselineV2.runs.find((r) => r.meta.mode === "prod-headless-dpr1")!;
    expect(evaluateProfile(resolveProfile(thresholds, "R"), prod1, files).results.some((x) => !x.pass)).toBe(true);
    expect(evaluateProfile(resolveProfile(thresholds, "no-regress"), prod1, files).results.every((x) => x.pass)).toBe(true);
  });
});

describe("release acceptance (profile A, out/release.json)", () => {
  const release = read("out/release.json") as { runs: (BenchRun & { meta: { seed?: number } })[] };
  it("profile A is R plus the rows of C7, M8 and C8", () => {
    const ids = (name: string) => resolveProfile(thresholds, name).rules;
    expect(resolveProfile(thresholds, "A").rules).toEqual([...ids("R"), ...ids("C7"), ...ids("M8"), ...ids("C8")]);
  });
  it("release.json holds the four gate modes at N = 100 and 400, seed v2", () => {
    expect(release.runs.map((r) => r.meta.mode).sort()).toEqual(["dev-headless-dpr1", "prod-headless-dpr1", "prod-headless-dpr2", "prod-headless-dpr2-nogpu"]);
    for (const r of release.runs) {
      expect(r.meta.sizes).toEqual([100, 400]);
      expect(r.meta.seed).toBe(2);
    }
  });
  it("every rule of A applies to release.json and reads a number there (the verdict itself is the bench's --check --assert A)", () => {
    for (const r of release.runs) {
      const v = evaluateProfile(resolveProfile(thresholds, "A"), r, files);
      expect(v.applied, r.meta.mode).toBeGreaterThan(0);
      expect(v.results.filter((x) => x.skipped || x.note).map((x) => `${r.meta.mode} N=${x.n} ${x.scenario} ${x.metric}: ${x.note ?? "skipped"}`)).toEqual([]);
    }
  });
  it("A passes release.json, and only by its two accepted exceptions; R alone still names those misses", () => {
    const accepted: string[] = [];
    for (const r of release.runs) {
      const v = evaluateProfile(resolveProfile(thresholds, "A"), r, files);
      expect(v.results.filter((x) => !x.pass).map((x) => `${r.meta.mode} N=${x.n} ${x.scenario} ${x.metric}`), r.meta.mode).toEqual([]);
      for (const x of v.results) if (x.accepted) accepted.push(`${x.accepted} ${r.meta.mode} N=${x.n} ${x.scenario}`);
    }
    expect(accepted.sort()).toEqual([
      "first-ever-cold-open prod-headless-dpr1 N=100 e_open_cold",
      "software-raster-full-pane-pan prod-headless-dpr2-nogpu N=100 g_pan_z035_full",
      "software-raster-full-pane-pan prod-headless-dpr2-nogpu N=400 g_pan_z035_full",
    ]);
    const rMisses = release.runs.flatMap((r) => evaluateProfile(resolveProfile(thresholds, "R"), r, files).results.filter((x) => !x.pass).map((x) => `${r.meta.mode} N=${x.n} ${x.scenario}`));
    expect(rMisses.sort()).toEqual(["prod-headless-dpr1 N=100 e_open_cold", "prod-headless-dpr2-nogpu N=100 g_pan_z035_full", "prod-headless-dpr2-nogpu N=400 g_pan_z035_full"]);
  });
  it("the exceptions loosen no frame-rate rule of a GPU mode, and only profile A carries any", () => {
    const withExceptions = Object.entries(thresholds.profiles).filter(([, p]) => (p.exceptions ?? []).length > 0).map(([n]) => n);
    expect(withExceptions).toEqual(["A"]);
    for (const x of resolveProfile(thresholds, "A").exceptions) {
      if (x.metric === "fps") expect(x.modes, x.id).toEqual(["prod-headless-dpr2-nogpu"]);
      else expect([x.id, x.metric, x.scenarios, x.sizes, x.requires?.map((q) => q.metric)]).toEqual(["first-ever-cold-open", "paintedMs", ["e_open_cold"], [100], ["mountedMs"]]);
    }
  });
});
