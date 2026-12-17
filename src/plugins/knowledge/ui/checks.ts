/**
 * Reading the verify plugin's `check.list` answer for the Checks section. The
 * answer's shape belongs to that plugin; this reads it defensively and turns
 * its accuracy into one line: "bad caught x/y · good passed x/y · unsure n ·
 * not checked n · let through: …". A check that has not been measured says so,
 * and a newer calibration that checked nothing shows apart as "last try: …"
 * (see `lastTryText`), never as the accuracy.
 */
export interface CheckRow {
  id: string;
  title: string;
  notCovered: string[];
  accuracy: string;
  lastTry: string;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))) : typeof v === "string" && v ? [v] : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const ratio = (v: unknown): string => {
  const o = obj(v);
  return num(o.right) !== undefined && num(o.total) !== undefined ? `${o.right}/${o.total}` : "?";
};

/** the verify plugin's Calibration: good / bad are { right, total }; letThrough lists the bad examples the check passed */
export function accuracyText(a: unknown): string {
  if (typeof a === "string") return a;
  if (!a || typeof a !== "object") return "not measured yet";
  const o = obj(a);
  const through = list(o.letThrough);
  return `bad caught ${ratio(o.bad)} · good passed ${ratio(o.good)} · unsure ${num(o.unsure) ?? "?"} · not checked ${num(o.notChecked) ?? "?"} · let through: ${through.length ? through.join(", ") : "none"}`;
}

/** a newer calibration that could not check anything — shown apart, never as the accuracy */
export function lastTryText(a: unknown): string {
  if (!a || typeof a !== "object") return "";
  const o = obj(a);
  return `last try: ${typeof o.reason === "string" && o.reason ? o.reason : "could not check anything"} (${num(o.notChecked) ?? "?"} not checked)`;
}

export function checkRows(value: unknown): CheckRow[] {
  const checks = (value as { checks?: unknown })?.checks;
  if (!Array.isArray(checks)) return [];
  return checks.map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    return { id: String(o.id ?? "?"), title: String(o.title ?? o.id ?? "?"), notCovered: list(o.notCovered), accuracy: accuracyText(o.accuracy), lastTry: lastTryText(o.lastAttempt) };
  });
}
