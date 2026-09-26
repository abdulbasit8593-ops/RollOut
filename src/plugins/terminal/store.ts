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
 */
import { create } from "zustand";
import type { EventCtx } from "../../kernel/protocol/events";
import type { KernelErrorLike } from "../../kernel/protocol/errors";
import { eventHub } from "../../kernel/events/hub";
import { perf } from "../../debug/perf";

export type TermLevel = "debug" | "info" | "warn" | "error";

/** FP3-2: which part of the app a line is about — derived from its TAG, so every writer gets one for free */
export type TermTopic = "api" | "generation" | "commands" | "runs" | "canvas" | "library" | "documents" | "studio" | "media" | "storage" | "plugins" | "workers" | "settings" | "app";
export const TOPICS: readonly TermTopic[] = ["api", "generation", "commands", "runs", "canvas", "library", "documents", "studio", "media", "storage", "plugins", "workers", "settings", "app"];
const TOPIC_OF_TAG: Record<string, TermTopic> = {
  flow: "api", "google-flow-nodes": "api", agent: "api", network: "api", http: "api", upload: "api", download: "api", mcp: "api",
  gen: "generation", queue: "generation", engine: "generation", provider: "generation", "gen-kit": "generation",
  cmd: "commands", action: "commands", recipes: "commands",
  run: "runs", processes: "runs",
  canvas: "canvas", node: "canvas", edge: "canvas", view: "canvas", project: "canvas", workspace: "canvas", clipboard: "canvas", frames: "canvas",
  library: "library", ingest: "library", scan: "library", lib: "library",
  docs: "documents", doc: "documents", "docs-hub": "documents", script: "documents",
  studio: "studio", timeline: "studio",
  media: "media", poster: "media", probe: "media", url: "media", shot: "media", grade: "media",
  storage: "storage", idb: "storage", autosave: "storage", db: "storage",
  plugin: "plugins", plugins: "plugins", boot: "plugins", prompts: "plugins", terminal: "plugins",
  worker: "workers", workers: "workers",
  settings: "settings", theme: "settings", secrets: "settings",
};
export function topicOf(tag: string): TermTopic {
  return TOPIC_OF_TAG[tag.toLowerCase()] ?? "app";
}

export interface TermEntry {
  id: number;
  time: string;
  level: TermLevel;
  tag: string;
  /** FP3-2: derived from the tag at push (topicOf) */
  topic: TermTopic;
  text: string;
  /** long-form payload (stack, response body) — collapsed behind a toggle */
  detail?: string;
  /** Date.now() at push — `time` is a locale string, nothing numeric to order against events (Phase 3) */
  ts?: number;
  /** correlation ids (commandId, nodeId, runId…) stamped by the caller (Phase 3) */
  ctx?: EventCtx;
}

export type TermFilter = TermLevel | "all";

/** The channel an entry belongs to: the plugin that wrote it, else "core". */
export function channelOf(e: TermEntry): string {
  return e.ctx?.pluginId ?? "core";
}

/** does a line match a search? the text, the tag, the topic and the correlation ids — never the detail (too slow, and it is behind an expander) */
export function entryMatches(e: TermEntry, q: string): boolean {
  if (!q) return true;
  const hay = `${e.text}\n${e.tag}\n${e.topic}\n${e.ctx ? Object.values(e.ctx).filter(Boolean).join(" ") : ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
}

/** The entries the panel shows: level AND channel AND topic AND search (a pure function of the state). */
export function visibleEntries(s: Pick<TerminalState, "entries" | "filter" | "channel"> & Partial<Pick<TerminalState, "topic" | "query">>): TermEntry[] {
  const topic = s.topic ?? "all";
  const q = (s.query ?? "").trim();
  return s.entries.filter((e) => (s.filter === "all" || e.level === s.filter) && (s.channel === "all" || channelOf(e) === s.channel) && (topic === "all" || e.topic === topic) && entryMatches(e, q));
}

/** Every channel that has written a line: "core" first, then the plugin ids in first-seen order. */
export function channelsOf(entries: TermEntry[]): string[] {
  const seen = new Set<string>(["core"]);
  for (const e of entries) seen.add(channelOf(e));
  return [...seen];
}

export interface TerminalState {
  open: boolean;
  entries: TermEntry[];
  filter: TermFilter;
  /** "all", "core", or a plugin id (Phase 7) */
  channel: string;
  /** FP3-2: one part of the app, or all */
  topic: TermTopic | "all";
  /** FP3-2: a substring search (see entryMatches) */
  query: string;
  /** errors logged while the drawer was closed — the red badge count */
  unseenErrors: number;
  toggle: () => void;
  setOpen: (open: boolean) => void;
  clear: () => void;
  setFilter: (f: TermFilter) => void;
  setChannel: (channel: string) => void;
  setTopic: (topic: TermTopic | "all") => void;
  setQuery: (query: string) => void;
  push: (level: TermLevel, tag: string, text: string, detail?: string, ctx?: EventCtx) => void;
}

/** FP3-2: the ring holds 2500 lines; when full the OLDEST NON-ERROR line goes first, so the bridge's chatter can never evict a real error (C17) */
export const MAX = 2500;
let nextId = 1;

/** room for one more line: below the cap nothing goes; at the cap the oldest non-error goes, else the oldest */
export function evictOne(entries: TermEntry[]): TermEntry[] {
  if (entries.length < MAX) return entries;
  const i = entries.findIndex((e) => e.level !== "error");
  return i >= 0 ? [...entries.slice(0, i), ...entries.slice(i + 1)] : entries.slice(1);
}

function stamp(): string {
  const d = new Date();
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, "0")}`; // 2026-09-20: milliseconds — two lines of one hitch read as one
}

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
  entries: [],
  filter: "all",
  channel: "all",
  topic: "all",
  query: "",
  unseenErrors: 0,
  toggle: () =>
    set((s) => {
      persistOpen(!s.open);
      return {
        open: !s.open,
        // opening the panel acknowledges the badge
        unseenErrors: s.open ? s.unseenErrors : 0,
      };
    }),
  setOpen: (open) =>
    set((s) => {
      persistOpen(open);
      return { open, unseenErrors: open ? 0 : s.unseenErrors };
    }),
  clear: () => set({ entries: [], unseenErrors: 0 }),
  setFilter: (f) => set({ filter: f }),
  setChannel: (channel) => set({ channel }),
  setTopic: (topic) => set({ topic }),
  setQuery: (query) => set({ query }),
  push: (level, tag, text, detail, ctx) => {
    const id = nextId++;
    set((s) => ({
      entries: [...evictOne(s.entries), { id, time: stamp(), ts: Date.now(), level, tag, topic: topicOf(tag), text, detail, ...(ctx ? { ctx } : {}) }],
      unseenErrors: level === "error" && !s.open ? s.unseenErrors + 1 : s.unseenErrors,
    }));
    // ids only — never the text (a wildcard listener must not become a second log)
    eventHub.emit("terminal.entry", { id, level, tag });
  },
}));
useTerminal.subscribe(() => perf.count("termNotifies")); // every Terminal store notification (the bench's idle-with-the-Terminal-open probe)

/** Legacy signature — existing narrate-style call sites stay untouched. */
export function log(tag: string, text: string): void {
  useTerminal.getState().push("info", tag, text);
}

/** The debug-first API for new code (engine, queue, flow client). The optional
 *  4th argument carries correlation ids (Phase 3). */
export const term = {
  debug: (tag: string, text: string, detail?: string, ctx?: EventCtx) => useTerminal.getState().push("debug", tag, text, detail, ctx),
  info: (tag: string, text: string, detail?: string, ctx?: EventCtx) => useTerminal.getState().push("info", tag, text, detail, ctx),
  warn: (tag: string, text: string, detail?: string, ctx?: EventCtx) => useTerminal.getState().push("warn", tag, text, detail, ctx),
  error: (tag: string, text: string, detail?: string, ctx?: EventCtx) => useTerminal.getState().push("error", tag, text, detail, ctx),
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
  "NOT_READY", "NO_CANVAS_VIEW", "NO_SELECTION", "PROJECT_OPEN",
]);

// Phase 3: the Terminal is a CONSUMER of the bus, not its private printer.
// The SERVICE subscribes to command.failed only. FP3-2: the app-side log
// bridge (src/state/logBridge.ts) subscribes to "*" and the action log ON THE
// APP'S BEHALF, at debug level — safe now that the ring evicts non-errors
// first (C17: chatter never pushes a real error out).
eventHub.on("command.failed", (e) => {
  const p = e.payload as { name: string; error: KernelErrorLike };
  const level = SOFT_CODES.has(p.error.code) ? "warn" : "error";
  useTerminal.getState().push(level, "cmd", `${p.name} failed: ${p.error.message}`, p.error.detail, e.ctx);
});
