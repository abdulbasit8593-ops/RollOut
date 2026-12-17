/**
 * Reading the verify plugin's `check.list` answer for the Checks section. The
 * answer's shape belongs to that plugin; this reads it defensively and turns
 * its accuracy into one line: "bad caught x/y · good passed x/y · let
 * through: …". A check that has not been measured says so.
 */
export interface CheckRow {
  id: string;
  title: string;
  notCovered: string[];
  accuracy: string;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))) : typeof v === "string" && v ? [v] : []);

export function accuracyText(a: unknown): string {
  if (typeof a === "string") return a;
  if (!a || typeof a !== "object") return "not measured yet";
  const o = a as Record<string, unknown>;
  const pair = (hit: unknown, all: unknown) => (num(hit) !== undefined && num(all) !== undefined ? `${num(hit)}/${num(all)}` : "?");
  const through = list(o.letThrough ?? o.let_through);
  return `bad caught ${pair(o.badCaught ?? o.bad_caught, o.badTotal ?? o.bad_total ?? o.bad)} · good passed ${pair(o.goodPassed ?? o.good_passed, o.goodTotal ?? o.good_total ?? o.good)} · let through: ${through.length ? through.join(", ") : "none"}`;
}

export function checkRows(value: unknown): CheckRow[] {
  const checks = (value as { checks?: unknown })?.checks;
  if (!Array.isArray(checks)) return [];
  return checks.map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    return { id: String(o.id ?? "?"), title: String(o.title ?? o.id ?? "?"), notCovered: list(o.notCovered), accuracy: accuracyText(o.accuracy) };
  });
}
