/**
 * The action log: the last N commands the bus ran, successes AND failures,
 * in order. It is a kernel structure (audit data lives here, never only in
 * the Terminal — C17); the Terminal's "Actions" chip renders it. Plain data
 * only: params are the zod-parsed values, errors are KernelErrorLike.
 */
import { SECRET_KEY_RE } from "../protocol/events";
import type { CommandSource, UndoMode } from "../protocol/commands";
import type { KernelErrorLike } from "../protocol/errors";
import type { EventCtx } from "../protocol/events";

export interface ActionEntry {
  id: string;
  name: string;
  source: CommandSource;
  pluginId?: string;
  ts: number;
  durationMs: number;
  ok: boolean;
  error?: KernelErrorLike;
  undo: UndoMode;
  /** a BOUNDED summary of the params (strings cut to 200 chars, arrays to 5 items, depth 3) — never the raw value */
  params: unknown;
  /** true when the handler took at least one undo snapshot in its synchronous window — the Actions chip offers Undo only then */
  snapshotted?: boolean;
  ctx?: EventCtx;
}

export const ACTION_LOG_LIMIT = 200;

/** Shrink params for the log: long strings, long arrays and deep objects are cut, counts are kept. Plain data in, plain data out. */
export function summarizeParams(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return v.length > 200 ? `${v.slice(0, 200)}… (+${v.length - 200} chars)` : v;
  if (typeof v !== "object" || v === null) return v;
  if (depth >= 3) return Array.isArray(v) ? `[${v.length} items]` : "{…}";
  if (Array.isArray(v)) {
    const head = v.slice(0, 5).map((x) => summarizeParams(x, depth + 1));
    return v.length > 5 ? [...head, `… (+${v.length - 5} more)`] : head;
  }
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = typeof val === "string" && SECRET_KEY_RE.test(k) ? "<secret>" : summarizeParams(val, depth + 1);
  return out;
}

export interface ActionLog {
  append(entry: ActionEntry): void;
  /** oldest → newest; the SAME array reference until the next change */
  entries(): readonly ActionEntry[];
  latest(): ActionEntry | undefined;
  subscribe(fn: () => void): () => void;
  clear(): void;
}

export function createActionLog(limit = ACTION_LOG_LIMIT): ActionLog {
  let list: readonly ActionEntry[] = [];
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((fn) => fn());
  return {
    append(entry) {
      list = list.length >= limit ? [...list.slice(list.length - limit + 1), entry] : [...list, entry];
      notify();
    },
    entries: () => list,
    latest: () => list[list.length - 1],
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    clear() {
      list = [];
      notify();
    },
  };
}
