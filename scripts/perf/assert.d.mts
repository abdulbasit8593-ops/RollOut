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
export interface GateProfile {
  about?: string;
  include?: string[];
  rules?: GateRule[];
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
  note?: string;
}
export function metricOf(row: SummaryRow | undefined, metric: string): unknown;
export function evaluateProfile(profile: GateProfile, run: BenchRun, files?: Record<string, { runs?: BenchRun[] }>): { applied: number; results: Verdict[] };
export function resolveProfile(thresholds: Thresholds, name: string, seen?: string[]): GateProfile & { rules: GateRule[] };
export function printVerdicts(name: string, mode: string, verdict: { results: Verdict[] }, print?: (line: string) => void): boolean;
