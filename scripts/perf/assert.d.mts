/** Types for assert.mjs (the release gate's pure judge), so the vitest suite can import it. */
export interface GateRule {
  id: string;
  modes?: string[];
  sizes?: number[];
  scenarios: string[];
  metric: string;
  min?: number;
  max?: number;
  ratioOf?: string;
  ratioOfScenario?: string;
  ratioOfMetric?: string;
}
/** an accepted miss of one rule: scoped to exact modes / sizes / scenarios, with its own limit and its reason */
export interface GateException {
  id: string;
  rule: string;
  metric: string;
  modes?: string[];
  sizes?: number[];
  scenarios: string[];
  min?: number;
  max?: number;
  requires?: { metric: string; min?: number; max?: number }[];
  why: string;
}
export interface GateProfile {
  about?: string;
  include?: string[];
  rules?: GateRule[];
  exceptions?: GateException[];
}
export interface Thresholds {
  about?: string;
  profiles: Record<string, GateProfile>;
}
export interface SummaryRow {
  n: number;
  scenario: string;
  metrics?: Record<string, number>;
  [column: string]: unknown;
}
export interface BenchRun {
  meta: { mode: string; sizes?: number[] };
  summary: SummaryRow[];
}
export interface Verdict {
  rule: string;
  n: number | null;
  scenario: string;
  metric: string;
  value: number | null;
  limit: string | null;
  pass: boolean;
  skipped?: boolean;
  /** the id of the accepted exception this result passed by */
  accepted?: string;
  note?: string;
}
export function metricOf(row: SummaryRow | undefined, metric: string): unknown;
export function evaluateProfile(profile: GateProfile, run: BenchRun, files?: Record<string, { runs?: BenchRun[] }>): { applied: number; results: Verdict[] };
export function resolveProfile(thresholds: Thresholds, name: string, seen?: string[]): GateProfile & { rules: GateRule[]; exceptions: GateException[] };
export function printVerdicts(name: string, mode: string, verdict: { results: Verdict[] }, print?: (line: string) => void): boolean;
