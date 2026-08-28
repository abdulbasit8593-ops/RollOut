/**
 * The action log: the last N commands the bus ran, successes AND failures,
 * in order. It is a kernel structure (audit data lives here, never only in
 * the Terminal — C17); the Terminal's "Actions" chip renders it. Plain data
 * only: params are the zod-parsed values, errors are KernelErrorLike.
 */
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
  params: unknown;
  ctx?: EventCtx;
}

export const ACTION_LOG_LIMIT = 200;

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
