/**
 * The release gate's judge: evaluate a bench run (canvas-bench.mjs output) against a
 * profile of scripts/perf/thresholds.json. Pure — no browser, no files except what the
 * caller passes in — so `canvas-bench.mjs --check <file> --assert <profile>` can re-judge
 * a stored result without running anything.
 *
 * A rule:
 *   { "id": "pans", "modes": ["prod-headless-dpr1", …], "sizes": [100, 400],
 *     "scenarios": ["a_pan_fresh", …], "metric": "fps",
 *     "min": 150 | "max": 7                                   an absolute limit
 *     "ratioOf": "baseline-v2", "max": 0.8                    ≤ 0.8 × the same row of that results file (same mode)
 *     "ratioOfScenario": "a_pan_fresh", "min": 0.95          ≥ 0.95 × another row of THIS run (same n)
 *     "ratioOfMetric": "deletedThumbs", "min": 1             ≥ 1 × another metric of the SAME row }
 * A profile may `include` other profiles (their rules are added first).
 * A rule applies to a run when the run's mode is in `modes` (or `modes` is absent). A size the
 * run did not measure is skipped; a scenario or metric the run lacks is a FAILURE (a gate that
 * cannot read its number must not pass). A profile none of whose rules apply to the run fails
 * too — "nothing checked" is never green.
 */

/** the value of `metric` on a summary row: a top-level column or a scenario-specific metric */
export function metricOf(row, metric) {
  if (!row) return undefined;
  if (row.metrics && metric in row.metrics) return row.metrics[metric];
  return row[metric];
}

const findRow = (run, n, scenario) => (run?.summary ?? []).find((r) => r.n === n && r.scenario === scenario);

/**
 * @param profile   thresholds.profiles[name]
 * @param run       one run of a results file ({ meta: { mode, sizes }, summary: [...] })
 * @param files     { "baseline-v2": <results doc> } — what ratioOf names
 * @returns { applied, results: [{ rule, n, scenario, metric, value, limit, pass, note }] }
 */
export function evaluateProfile(profile, run, files = {}) {
  const mode = run.meta.mode;
  const sizes = run.meta.sizes ?? [...new Set((run.summary ?? []).map((r) => r.n))];
  const results = [];
  let applied = 0;
  for (const rule of profile.rules ?? []) {
    if (rule.modes && !rule.modes.includes(mode)) continue;
    applied++;
    const ruleSizes = rule.sizes ?? sizes;
    for (const n of ruleSizes) {
      if (!sizes.includes(n)) {
        results.push({ rule: rule.id, n, scenario: "*", metric: rule.metric, value: null, limit: null, pass: true, skipped: true, note: `N=${n} not measured in this run` });
        continue;
      }
      for (const scenario of rule.scenarios) {
        const row = findRow(run, n, scenario);
        const value = metricOf(row, rule.metric);
        const base = { rule: rule.id, n, scenario, metric: rule.metric, value: value ?? null };
        if (!row) {
          results.push({ ...base, limit: null, pass: false, note: "scenario missing from the run" });
          continue;
        }
        if (typeof value !== "number" || Number.isNaN(value)) {
          results.push({ ...base, limit: null, pass: false, note: `no "${rule.metric}" on this row${row.notes ? ` (${row.notes})` : ""}` });
          continue;
        }
        let ref = 1;
        let refNote = "";
        if (rule.ratioOf) {
          const doc = files[rule.ratioOf];
          const other = doc?.runs?.find((r) => r.meta.mode === mode);
          const ov = metricOf(findRow(other, n, scenario), rule.metric);
          if (typeof ov !== "number") {
            results.push({ ...base, limit: null, pass: false, note: `${rule.ratioOf} has no ${mode} N=${n} ${scenario} ${rule.metric}` });
            continue;
          }
          ref = ov;
          refNote = ` × ${rule.ratioOf} ${ov}`;
        } else if (rule.ratioOfMetric) {
          const ov = metricOf(row, rule.ratioOfMetric);
          if (typeof ov !== "number") {
            results.push({ ...base, limit: null, pass: false, note: `no "${rule.ratioOfMetric}" on this row` });
            continue;
          }
          ref = ov;
          refNote = ` × ${rule.ratioOfMetric} ${ov}`;
        } else if (rule.ratioOfScenario) {
          const ov = metricOf(findRow(run, n, rule.ratioOfScenario), rule.metric);
          if (typeof ov !== "number") {
            results.push({ ...base, limit: null, pass: false, note: `no ${rule.ratioOfScenario} ${rule.metric} in this run` });
            continue;
          }
          ref = ov;
          refNote = ` × ${rule.ratioOfScenario} ${ov}`;
        }
        const r1 = (v) => Math.round(v * 100) / 100;
        if (typeof rule.min === "number") {
          const limit = r1(rule.min * ref);
          results.push({ ...base, limit: `>= ${limit}${refNote ? ` (${rule.min}${refNote})` : ""}`, pass: value >= limit });
        }
        if (typeof rule.max === "number") {
          const limit = r1(rule.max * ref);
          results.push({ ...base, limit: `<= ${limit}${refNote ? ` (${rule.max}${refNote})` : ""}`, pass: value <= limit });
        }
      }
    }
  }
  if (applied === 0) results.push({ rule: "(profile)", n: null, scenario: "*", metric: "-", value: null, limit: null, pass: false, note: `no rule of this profile applies to mode ${mode}` });
  else if (results.every((r) => r.skipped)) results.push({ rule: "(profile)", n: null, scenario: "*", metric: "-", value: null, limit: null, pass: false, note: `nothing checked: this run measured none of the sizes the rules name` });
  return { applied, results };
}

/** a profile with its `include`s resolved (rules of the included profiles first; cycles refused) */
export function resolveProfile(thresholds, name, seen = []) {
  const p = thresholds.profiles?.[name];
  if (!p) throw new Error(`thresholds.json has no profile "${name}" (profiles: ${Object.keys(thresholds.profiles ?? {}).join(", ")})`);
  if (seen.includes(name)) throw new Error(`thresholds.json: profile include cycle ${[...seen, name].join(" -> ")}`);
  const rules = [];
  for (const inc of p.include ?? []) rules.push(...resolveProfile(thresholds, inc, [...seen, name]).rules);
  rules.push(...(p.rules ?? []));
  return { ...p, rules };
}

/** print the verdicts; returns true when every applicable check passed */
export function printVerdicts(name, mode, { results }, print = console.log) {
  const failed = results.filter((r) => !r.pass);
  print(`\nASSERT ${name} on ${mode}: ${results.filter((r) => r.pass && !r.skipped).length} pass, ${failed.length} fail${results.some((r) => r.skipped) ? `, ${results.filter((r) => r.skipped).length} skipped` : ""}`);
  for (const r of results) {
    const tag = r.skipped ? "skip" : r.pass ? "ok  " : "FAIL";
    print(`  ${tag} ${String(r.rule).padEnd(14)} N=${String(r.n ?? "-").padEnd(4)} ${String(r.scenario).padEnd(24)} ${String(r.metric).padEnd(20)} ${String(r.value ?? "-").padEnd(10)} ${r.limit ?? ""}${r.note ? `  (${r.note})` : ""}`);
  }
  return failed.length === 0;
}
