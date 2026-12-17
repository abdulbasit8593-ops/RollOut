/**
 * The app-wide terminal, rebuilt debug-first. Every entry carries a LEVEL
 * (debug / info / warn / error) and can carry a DETAIL payload — the full
 * stack, API response body, or JSON that would be noise inline but is gold
 * when copied into a bug report. The drawer filters by level, shows a red
 * unseen-error badge while collapsed, and puts a copy button on every entry.
 *
 * Call sites:
 *   log(tag, text)                        — legacy, maps to info (9 modules)
 *   term.debug|info|warn|error(tag, text, detail?)
 *
 * Phase 7: this is the log SERVICE of the Terminal plugin (src/plugins/terminal/).
 * It is module-evaluated and always on — a disabled panel must never silence
 * the narration. The panel adds a per-plugin CHANNEL filter: every entry is
 * attributed by the pluginId the SDK stamps in its ctx ("core" when none).
 *
 * The lines live in `termLog` (log.ts: the ring, the counters, one
 * notification per frame); `useTerminal` keeps the drawer's UI state only
 * (open, the four filters, the badge's acknowledgement). This file keeps the
 * public API every writer and reader imports: `log`, `term`, `formatEntry`,
 * `visibleEntries`, `topicOf`, `channelOf`, `SOFT_CODES`.
 */
import { create } from "zustand";
import { useSyncExternalStore } from "react";
import type { EventCtx } from "../../kernel/protocol/events";
import type { KernelErrorLike } from "../../kernel/protocol/errors";
import { eventHub } from "../../kernel/events/hub";
import { perf } from "../../debug/perf";
import { channelOf, termLog, TERM_CAPACITY, type TermCounts, type TermEntry, type TermLevel, type TermTopic } from "./log";

export { channelOf, termLog, topicOf, TOPICS, type TermCounts, type TermEntry, type TermLevel, type TermTopic } from "./log";

export type TermFilter = TermLevel | "all";

/** does a line match a search? the text, the tag, the topic and the correlation ids — never the detail (too slow) */
export function entryMatches(e: TermEntry, q: string): boolean {
  if (!q) return true;
  const hay = `${e.text}\n${e.tag}\n${e.topic}\n${e.ctx ? Object.values(e.ctx).filter(Boolean).join(" ") : ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

/** what visibleEntries filters: the lines plus the drawer's filters (topic and query optional) */
export interface VisibleQuery {
  entries: readonly TermEntry[];
  filter: TermFilter;
  channel: string;
  topic?: TermTopic | "all";
  query?: string;
}

/** The entries the panel shows: level AND channel AND topic AND search (a pure function of the state). */
export function visibleEntries(s: VisibleQuery): TermEntry[] {
  const topic = s.topic ?? "all";
  const q = (s.query ?? "").trim();
  return s.entries.filter((e) => (s.filter === "all" || e.level === s.filter) && (s.channel === "all" || channelOf(e) === s.channel) && (topic === "all" || e.topic === topic) && entryMatches(e, q));
}

/** Every channel that has written a line: "core" first, then the plugin ids in first-seen order (the service keeps the same list at push: termLog.channels()). */
export function channelsOf(entries: readonly TermEntry[]): string[] {
  const seen = new Set<string>(["core"]);
  for (const e of entries) seen.add(channelOf(e));
  return [...seen];
}

/** The drawer's UI state ONLY — the lines live in `termLog` (the rebuild's data plane, R6). */
export interface TerminalState {
  open: boolean;
  filter: TermFilter;
  /** "all", "core", or a plugin id (Phase 7) */
  channel: string;
  /** FP3-2: one part of the app, or all */
  topic: TermTopic | "all";
  /** FP3-2: a substring search (see entryMatches) */
  query: string;
  /** termLog's errorSeq when the drawer last opened or closed — unseen errors = errorSeq - ackErrorSeq */
  ackErrorSeq: number;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  /** empties the log (termLog.clear) and acknowledges the badge */
  clear: () => void;
  setFilter: (f: TermFilter) => void;
  setChannel: (channel: string) => void;
  setTopic: (topic: TermTopic | "all") => void;
  setQuery: (query: string) => void;
  /** the service's push, kept for the call sites that reach the store */
  push: (level: TermLevel, tag: string, text: string, detail?: string, ctx?: EventCtx) => void;
}

/** FP3-2: the ring holds 2500 lines; when full the OLDEST NON-ERROR line goes first, so the bridge's chatter can never evict a real error (C17 — the rule lives in termLog's two lanes) */
export const MAX = TERM_CAPACITY;

/** Open by default — the terminal is a first-class debugging surface now.
 *  The choice persists per machine (guarded: no localStorage in tests). */
function initialOpen(): boolean {
  try {
    if (typeof localStorage !== "undefined") return localStorage.getItem("bcv:terminal-open") !== "0";
  } catch {
    /* ignore */
  }
  return true;
}

function persistOpen(open: boolean): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem("bcv:terminal-open", open ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export const useTerminal = create<TerminalState>((set) => ({
  open: initialOpen(),
  filter: "all",
  channel: "all",
  topic: "all",
  query: "",
  ackErrorSeq: 0,
  // opening acknowledges the badge; so does closing (the errors were on screen while it was open)
  toggle: () =>
    set((s) => {
      persistOpen(!s.open);
      return { open: !s.open, ackErrorSeq: termLog.counts().errorSeq };
    }),
  setOpen: (open) =>
    set((s) => {
      persistOpen(open);
      return open === s.open ? { open } : { open, ackErrorSeq: termLog.counts().errorSeq };
    }),
  clear: () => {
    termLog.clear();
    set({ ackErrorSeq: termLog.counts().errorSeq });
  },
  setFilter: (f) => set({ filter: f }),
  setChannel: (channel) => set({ channel }),
  setTopic: (topic) => set({ topic }),
  setQuery: (query) => set({ query }),
  push: (level, tag, text, detail, ctx) => void termLog.push(level, tag, text, detail, ctx),
}));
useTerminal.subscribe(() => perf.count("termNotifies")); // a UI-state change is a Terminal notification too (the bench's idle probe, the HUD)

/** errors the badge shows: pushed since the drawer last opened or closed (pure over the two stores) */
export function unseenErrors(ackErrorSeq: number = useTerminal.getState().ackErrorSeq, counts: TermCounts = termLog.counts()): number {
  return Math.max(0, counts.errorSeq - ackErrorSeq);
}

/** the log's counters (O(1)); re-renders at most once per frame */
export function useTermCounts(): TermCounts {
  return useSyncExternalStore(termLog.subscribe, termLog.counts, termLog.counts);
}
/** the log's version: the memo key for whatever derives from termLog.entries() */
export function useTermVersion(): number {
  return useSyncExternalStore(termLog.subscribe, termLog.version, termLog.version);
}
/** the shell bar's red badge */
export function useUnseenErrors(): number {
  const counts = useTermCounts();
  const ack = useTerminal((s) => s.ackErrorSeq);
  return unseenErrors(ack, counts);
}
/** the channels that wrote a line: "core" first, then plugins in first-seen order */
export function useTermChannels(): readonly string[] {
  return useSyncExternalStore(termLog.subscribe, termLog.channels, termLog.channels);
}

/** Legacy signature — existing narrate-style call sites stay untouched. */
export function log(tag: string, text: string): void {
  termLog.push("info", tag, text);
}

/** The debug-first API for new code (engine, queue, flow client). The optional
 *  4th argument carries correlation ids (Phase 3). */
export const term = {
  debug: (tag: string, text: string, detail?: string, ctx?: EventCtx): void => void termLog.push("debug", tag, text, detail, ctx),
  info: (tag: string, text: string, detail?: string, ctx?: EventCtx): void => void termLog.push("info", tag, text, detail, ctx),
  warn: (tag: string, text: string, detail?: string, ctx?: EventCtx): void => void termLog.push("warn", tag, text, detail, ctx),
  error: (tag: string, text: string, detail?: string, ctx?: EventCtx): void => void termLog.push("error", tag, text, detail, ctx),
  /** The same four with the ctx pre-bound — for a whole narrated flow (a queue job, a handler). */
  withCtx(ctx: EventCtx | undefined) {
    if (!ctx) return term;
    return {
      debug: (tag: string, text: string, detail?: string) => term.debug(tag, text, detail, ctx),
      info: (tag: string, text: string, detail?: string) => term.info(tag, text, detail, ctx),
      warn: (tag: string, text: string, detail?: string) => term.warn(tag, text, detail, ctx),
      error: (tag: string, text: string, detail?: string) => term.error(tag, text, detail, ctx),
    };
  },
};

/** One line per entry, detail included — what the copy button writes. The
 *  correlation ids are appended so a pasted line says who caused it. */
export function formatEntry(e: TermEntry): string {
  const ids = e.ctx
    ? (
        [
          ["plugin", e.ctx.pluginId],
          ["run", e.ctx.runId],
          ["node", e.ctx.nodeId],
          ["cmd", e.ctx.commandId],
          ["canvas", e.ctx.canvasId],
        ] as const
      )
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ")
    : "";
  const head = `${e.time} [${e.level.toUpperCase()}] [${e.tag}] ${e.text}${ids ? ` · ${ids}` : ""}`;
  return e.detail ? `${head}\n${e.detail}` : head;
}

/** Errors that mean "the caller got it wrong", not "something broke" — warn, do not scream. */
export const SOFT_CODES: ReadonlySet<string> = new Set([
  "NOT_AVAILABLE", "BAD_PARAMS", "UNKNOWN_COMMAND", "NOT_FOUND", "REJECTED", "SINGLE_CANVAS", "EMPTY_CLIPBOARD",
  "CATEGORY_DISABLED", "NOT_A_GENERATOR", "EMPTY_DOC", "WRONG_PROJECT", "UNSUPPORTED_ITEM", "UNSUPPORTED_NODE",
  "NOT_READY", "NO_CANVAS_VIEW", "NO_SELECTION", "PROJECT_OPEN", "BUSY",
  "DERIVED_CANVAS", // a structure command on a canvas drawn from a plan: change the plan instead
  "NEEDS_APPROVAL", // the spend gate: a paid command waits for a person's approved amount — nothing broke
]);

// Phase 3: the Terminal is a CONSUMER of the bus, not its private printer.
// The SERVICE subscribes to command.failed only. FP3-2: the app-side log
// bridge (src/state/logBridge.ts) subscribes to "*" and the action log ON THE
// APP'S BEHALF, at debug level — safe now that the ring evicts non-errors
// first (C17: chatter never pushes a real error out).
eventHub.on("command.failed", (e) => {
  const p = e.payload as { name: string; error: KernelErrorLike };
  const level = SOFT_CODES.has(p.error.code) ? "warn" : "error";
  termLog.push(level, "cmd", `${p.name} failed: ${p.error.message}`, p.error.detail, e.ctx);
});
