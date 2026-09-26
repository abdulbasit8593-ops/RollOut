/**
 * The Terminal's log as a DATA SERVICE (the canvas rebuild, data plane R6).
 *
 * A line is pushed in O(1) into one of two circular lanes — `errors` and
 * `others` — so the C17 rule (at the cap the oldest NON-error goes, else the
 * oldest error) never scans or copies the ring. The counters (per level, the
 * monotonic `errorSeq`, the last line) are kept at push / evict / clear, so the
 * shell bar reads them in O(1). `entries()` merges the lanes by id ONCE per
 * version and hands the same array back until the next push. Subscribers hear
 * at most ONE notification per animation frame (a burst of 500 lines = 1), so
 * a chatty moment costs the drawer one render, not five hundred.
 *
 * Nothing React here: the hooks live in `store.ts` (`useSyncExternalStore`
 * over this service); the drawer windows its rows with `termWindow.ts`.
 */
import type { EventCtx } from "../../kernel/protocol/events";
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
  /** long-form payload (stack, response body) — printed under the line */
  detail?: string;
  /** Date.now() at push — `time` is a locale string, nothing numeric to order against events (Phase 3) */
  ts?: number;
  /** correlation ids (commandId, nodeId, runId…) stamped by the caller (Phase 3) */
  ctx?: EventCtx;
}

/** The channel an entry belongs to: the plugin that wrote it, else "core". */
export function channelOf(e: TermEntry): string {
  return e.ctx?.pluginId ?? "core";
}

export interface TermCounts {
  readonly total: number;
  readonly debug: number;
  readonly info: number;
  readonly warn: number;
  readonly error: number;
  /** errors ever pushed this session (monotonic, survives clear) — unseen = errorSeq - ackErrorSeq */
  readonly errorSeq: number;
  readonly last: TermEntry | null;
}

export interface TermLogService {
  /** the ring's size: 2500 lines */
  readonly capacity: number;
  push(level: TermLevel, tag: string, text: string, detail?: string, ctx?: EventCtx): TermEntry;
  clear(): void;
  /** oldest → newest; ONE cached array per version (the same identity until the next push / clear) */
  entries(): readonly TermEntry[];
  /** O(1): kept at push / evict / clear; a new object per version, the same one between */
  counts(): TermCounts;
  /** "core" first, then the plugin ids in first-seen order; kept at push, reset by clear */
  channels(): readonly string[];
  version(): number;
  /** at most ONE notification per animation frame (a timer when the page is hidden, synchronous without rAF) */
  subscribe(cb: () => void): () => void;
}

/** FP3-2: the ring holds 2500 lines; when full the OLDEST NON-ERROR line goes first (C17) */
export const TERM_CAPACITY = 2500;

/** A fixed-size circular FIFO: push, shift and index in O(1). */
class Lane {
  private buf: (TermEntry | undefined)[];
  private head = 0;
  size = 0;
  constructor(private readonly cap: number) {
    this.buf = new Array<TermEntry | undefined>(cap);
  }
  push(e: TermEntry): void {
    this.buf[(this.head + this.size) % this.cap] = e;
    this.size++;
  }
  shift(): TermEntry {
    const e = this.buf[this.head] as TermEntry;
    this.buf[this.head] = undefined;
    this.head = (this.head + 1) % this.cap;
    this.size--;
    return e;
  }
  at(i: number): TermEntry {
    return this.buf[(this.head + i) % this.cap] as TermEntry;
  }
  reset(): void {
    this.buf = new Array<TermEntry | undefined>(this.cap);
    this.head = 0;
    this.size = 0;
  }
}

/** how a notification is put off to the next frame; null = notify synchronously */
export type FrameScheduler = ((flush: () => void) => void) | null;

function defaultScheduler(): FrameScheduler {
  if (typeof requestAnimationFrame !== "function") return null;
  return (flush) => {
    // a hidden page runs no frames: a timer keeps the counters honest for whoever listens
    if (typeof document !== "undefined" && document.hidden) setTimeout(flush, 16);
    else requestAnimationFrame(() => flush());
  };
}

function stamp(): string {
  const d = new Date();
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, "0")}`; // 2026-09-20: milliseconds — two lines of one hitch read as one
}

export interface TermLogOptions {
  capacity?: number;
  /** undefined = requestAnimationFrame when the host has it; null = synchronous */
  schedule?: FrameScheduler;
  /** called synchronously with every new line (the singleton announces `terminal.entry`) */
  onPush?: (e: TermEntry) => void;
  /** called once per delivered notification (the singleton counts `termNotifies`) */
  onNotify?: () => void;
  now?: () => number;
  time?: () => string;
}

export function createTermLog(opts: TermLogOptions = {}): TermLogService {
  const capacity = opts.capacity ?? TERM_CAPACITY;
  const schedule = opts.schedule === undefined ? defaultScheduler() : opts.schedule;
  const now = opts.now ?? (() => Date.now());
  const time = opts.time ?? stamp;
  const errors = new Lane(capacity);
  const others = new Lane(capacity);
  const listeners = new Set<() => void>();
  const byLevel = { debug: 0, info: 0, warn: 0, error: 0 };
  let nextId = 1;
  let ver = 0;
  let errorSeq = 0;
  let last: TermEntry | null = null;
  let seen = new Set<string>(["core"]);
  let channelList: readonly string[] = ["core"];
  let entriesCache: { ver: number; list: readonly TermEntry[] } | null = null;
  let countsCache: { ver: number; counts: TermCounts } | null = null;
  let pending = false;

  const flush = () => {
    pending = false;
    if (listeners.size === 0) return;
    opts.onNotify?.();
    for (const cb of [...listeners]) cb();
  };
  const changed = () => {
    ver++;
    if (listeners.size === 0) return; // nobody listens: nothing to schedule (a reader asks version() / entries() directly)
    if (!schedule) return flush();
    if (pending) return;
    pending = true;
    schedule(flush);
  };

  const evictOne = () => {
    const gone = others.size > 0 ? others.shift() : errors.shift();
    byLevel[gone.level]--;
  };

  return {
    capacity,
    push(level, tag, text, detail, ctx) {
      if (errors.size + others.size >= capacity) evictOne();
      const e: TermEntry = { id: nextId++, time: time(), ts: now(), level, tag, topic: topicOf(tag), text, detail, ...(ctx ? { ctx } : {}) };
      (level === "error" ? errors : others).push(e);
      byLevel[level]++;
      if (level === "error") errorSeq++;
      last = e;
      const ch = channelOf(e);
      if (!seen.has(ch)) {
        seen.add(ch);
        channelList = [...seen];
      }
      changed();
      opts.onPush?.(e);
      return e;
    },
    clear() {
      errors.reset();
      others.reset();
      byLevel.debug = byLevel.info = byLevel.warn = byLevel.error = 0;
      last = null;
      seen = new Set(["core"]);
      channelList = ["core"];
      changed();
    },
    entries() {
      if (entriesCache && entriesCache.ver === ver) return entriesCache.list;
      // the two lanes are each in id order: one merge pass
      const out: TermEntry[] = new Array(errors.size + others.size);
      let i = 0;
      let j = 0;
      let k = 0;
      while (i < errors.size && j < others.size) {
        const a = errors.at(i);
        const b = others.at(j);
        if (a.id < b.id) {
          out[k++] = a;
          i++;
        } else {
          out[k++] = b;
          j++;
        }
      }
      while (i < errors.size) out[k++] = errors.at(i++);
      while (j < others.size) out[k++] = others.at(j++);
      entriesCache = { ver, list: out };
      return out;
    },
    counts() {
      if (countsCache && countsCache.ver === ver) return countsCache.counts;
      const counts: TermCounts = { total: errors.size + others.size, debug: byLevel.debug, info: byLevel.info, warn: byLevel.warn, error: byLevel.error, errorSeq, last };
      countsCache = { ver, counts };
      return counts;
    },
    channels: () => channelList,
    version: () => ver,
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}

/** The app's one log. Module-evaluated and always on (a disabled drawer never silences the narration). */
export const termLog: TermLogService = createTermLog({
  // ids only — never the text (a wildcard listener must not become a second log)
  onPush: (e) => void eventHub.emit("terminal.entry", { id: e.id, level: e.level, tag: e.tag }),
  onNotify: () => perf.count("termNotifies"), // the bench's idle-with-the-Terminal-open probe, the HUD
});
