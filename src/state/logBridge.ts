/**
 * The log bridge (FP3-2): "everything that happens shows in the Terminal".
 * One module subscribes ONCE to the seams the app already has and turns them
 * into Terminal lines — nothing else in the app needs to remember to log:
 *
 *   • the kernel action log → one debug "cmd" line per SUCCESSFUL command
 *     (source, plugin, duration, whether it snapshotted; the bounded params
 *     as the detail). Failures are already narrated by the Terminal service
 *     (its command.failed subscription) — never twice. A `risk: "read"`
 *     command writes no action-log entry, so it has no line here (and no
 *     HUD span): the narration keeps decisions, not polling.
 *   • the event hub, `*` → one line per event (runs, canvas, ingest, media,
 *     plugins, settings, theme, engine, a plugin's own events), except the
 *     chatter that has its own narrator or fires many times a second
 *     (`terminal.entry` — the loop; `command.*`; `run.progress`;
 *     `canvas.changed`; `media.urlMinted`; `work.pendingChanged`;
 *     `worker.statusChanged`).
 *   • window `error` / `unhandledrejection` → error lines with the stack.
 *
 * Every line is DEBUG unless it says something went wrong, and the Terminal's
 * ring evicts the oldest non-error first, so this chatter can never push a
 * real error out (C17). Payloads are bounded; a settings change logs the KEY
 * only — never a value (C30). Pure narration is exported for the tests.
 */
import { eventHub } from "../kernel/events/hub";
import { perf } from "../debug/perf";
import { commandBus } from "../kernel/commands/bus";
import type { ActionEntry, ActionLog } from "../kernel/commands/actionLog";
import type { EventEnvelope } from "../kernel/protocol/events";
import type { EventHub } from "../kernel/events/hub";
import { term, type TermLevel } from "../plugins/terminal/store";

export interface Narration {
  level: TermLevel;
  tag: string;
  text: string;
  detail?: string;
}

/** events with their own narrator, or too frequent to be lines */
export const SKIPPED_EVENTS: ReadonlySet<string> = new Set(["terminal.entry", "command.dispatched", "command.completed", "command.failed", "run.progress", "canvas.changed", "media.urlMinted", "work.pendingChanged", "worker.statusChanged"]);

const MAX_DETAIL = 2000;
export function bounded(v: unknown, max = MAX_DETAIL): string | undefined {
  if (v === undefined || v === null) return undefined;
  try {
    const s = typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? "");
    if (!s || s === "{}" || s === "[]") return undefined;
    return s.length > max ? `${s.slice(0, max)}…` : s;
  } catch {
    return String(v);
  }
}

type P = Record<string, unknown>;
const str = (v: unknown, fb = "?") => (typeof v === "string" || typeof v === "number" ? String(v) : fb);
const errText = (e: unknown) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : e ? String(e) : "");

/** One event → one line (null = say nothing). Pure. */
export function narrateEvent(env: Pick<EventEnvelope, "name" | "payload">): Narration | null {
  if (SKIPPED_EVENTS.has(env.name)) return null;
  const p = (env.payload ?? {}) as P;
  switch (env.name) {
    case "run.created":
      return { level: "debug", tag: "run", text: `${str(p.kind)} "${str(p.label, "")}" created${p.pluginId ? ` by ${str(p.pluginId)}` : ""} · ${str(p.runId)}` };
    case "run.statusChanged":
      return { level: p.status === "failed" ? "warn" : "debug", tag: "run", text: `${str(p.runId)} → ${str(p.status)}${p.error ? `: ${errText(p.error)}` : ""}` };
    case "run.finished":
      return { level: p.status === "failed" ? "warn" : "debug", tag: "run", text: `${str(p.kind)} ${str(p.status)} after ${str(p.durationMs, "?")} ms (waited ${str(p.waitedMs, "?")} ms)${p.error ? `: ${errText(p.error)}` : ""} · ${str(p.runId)}` };
    case "canvas.opened":
      return { level: "info", tag: "canvas", text: `opened "${str(p.name, "")}" (${str(p.nodes, "?")} nodes) · ${str(p.canvasId)}` };
    case "canvas.saved":
      return { level: "debug", tag: "storage", text: `autosaved ${str(p.canvasId)} rev ${str(p.rev)} — ${str(p.nodes, "?")} nodes / ${str(p.edges, "?")} edges in ${str(p.ms, "?")} ms${Array.isArray(p.dirtyNodes) ? ` · ${p.dirtyNodes.length} changed${Array.isArray(p.removedNodes) && p.removedNodes.length ? `, ${p.removedNodes.length} removed` : ""}` : ""}` };
    case "canvas.edgeCreated":
      return { level: "debug", tag: "canvas", text: `edge ${str(p.source)} → ${str(p.target)} (${str(p.kind, "edge")}${p.slot ? ` ${str(p.slot)}` : ""})` };
    case "node.statusChanged":
      return { level: "debug", tag: "node", text: `${str(p.nodeId)} → ${str(p.status)}${p.runId ? ` (${str(p.runId)}${p.recorded ? ", recorded" : ""})` : ""}` };
    case "ingest.dropped":
      return { level: "info", tag: "ingest", text: `${str(p.count, "?")} file(s) dropped on the canvas` };
    case "ingest.probed":
      return p.ok === false
        ? { level: "warn", tag: "ingest", text: `probe of ${str(p.nodeId)} FAILED after ${str(p.ms, "?")} ms: ${str(p.error, "unknown error")}` }
        : { level: "debug", tag: "ingest", text: `probed ${str(p.nodeId)} in ${str(p.ms, "?")} ms` };
    case "media.probeCached":
      return { level: "debug", tag: "media", text: `probe cache hit${p.nodeId ? ` for ${str(p.nodeId)}` : ""} · ${str(p.cacheKey)}` };
    case "media.urlReplaced":
      return { level: "debug", tag: "media", text: `the URL of ${str(p.key)} was replaced (a poster was re-made)` };
    case "plugin.activated":
      return { level: "debug", tag: "plugins", text: `${str(p.pluginId)} v${str(p.version, "?")} active` };
    case "plugin.failed":
      return { level: "error", tag: "plugins", text: `${str(p.pluginId)} FAILED to activate: ${errText(p.error) || "see detail"}`, detail: bounded(p.error) };
    case "plugin.deactivated":
      return { level: "info", tag: "plugins", text: `${str(p.pluginId)} deactivated` };
    case "plugin.disabled":
      return { level: "info", tag: "plugins", text: `${str(p.pluginId)} disabled` };
    case "plugin.installed":
      return { level: "info", tag: "plugins", text: `${str(p.pluginId)} v${str(p.version, "?")} installed` };
    case "settings.changed":
      return { level: "debug", tag: "settings", text: `${str(p.pluginId)}.${str(p.key)} changed` }; // the KEY only — never a value (C30)
    case "theme.changed":
      return { level: "info", tag: "theme", text: `theme → ${str(p.id)}` };
    case "engine.modeChanged":
      return { level: "info", tag: "engine", text: `engine → ${str(p.mode)}` };
    case "docsHub.indexed":
      return { level: "debug", tag: "plugins", text: `docs hub re-indexed${p.count !== undefined ? ` (${str(p.count)} pages)` : ""}` };
    case "studio.poolChanged":
      return { level: "debug", tag: "studio", text: `the media pool changed${p.count !== undefined ? ` (${str(p.count)} ready videos)` : ""}` };
    default: {
      // a plugin's own event (namespace.verbObject) — the namespace is the tag, the payload the detail
      const dot = env.name.indexOf(".");
      return { level: "debug", tag: dot > 0 ? env.name.slice(0, dot) : "event", text: env.name, detail: bounded(env.payload) };
    }
  }
}

/** One SUCCESSFUL action-log entry → one line (failures are the Terminal service's). Pure. */
export function narrateAction(a: ActionEntry): Narration | null {
  if (!a.ok) return null;
  return {
    level: "debug",
    tag: "cmd",
    text: `${a.name} · ${a.source}${a.pluginId ? ` · ${a.pluginId}` : ""} · ${a.durationMs} ms${a.snapshotted ? " · snapshot" : ""}${a.undo === "none" ? "" : ` · undo:${a.undo}`}`,
    detail: bounded(a.params),
  };
}

export interface LogBridgeDeps {
  hub: EventHub;
  actionLog: ActionLog;
  /** the window to watch for uncaught errors (null headless) */
  win: Pick<Window, "addEventListener" | "removeEventListener"> | null;
}

/** Subscribe once; returns the disposer. */
export function installLogBridge(deps: LogBridgeDeps = { hub: eventHub, actionLog: commandBus.actionLog, win: typeof window !== "undefined" ? window : null }): () => void {
  const offHub = deps.hub.on("*", (env) => {
    perf.count("hubEvents"); // 2026-09-18: the HUD's events/s
    const n = narrateEvent(env);
    if (n) term.withCtx(env.ctx)[n.level](n.tag, n.text, n.detail);
  });
  // the action log is a ring: walk back from its end to the last id we narrated
  let lastId: string | null = deps.actionLog.entries().at(-1)?.id ?? null;
  const offActions = deps.actionLog.subscribe(() => {
    const all = deps.actionLog.entries();
    const fresh: ActionEntry[] = [];
    for (let i = all.length - 1; i >= 0 && all[i].id !== lastId; i--) fresh.push(all[i]);
    if (fresh.length === 0) return;
    lastId = all.at(-1)?.id ?? lastId;
    for (const a of fresh.reverse()) {
      perf.span(a.name, a.durationMs); // 2026-09-20: the HUD names the slow commands
      const n = narrateAction(a);
      if (n) term.withCtx({ ...a.ctx, commandId: a.id })[n.level](n.tag, n.text, n.detail);
    }
  });
  const onError = (e: ErrorEvent) => {
    // Chromium reports this when an observer's callback changed layout in the same frame; the frame is simply re-laid out — a debug line, not an error
    const benign = /ResizeObserver loop/.test(e.message ?? "");
    term[benign ? "debug" : "error"]("app", `${benign ? "Benign" : "Uncaught error"}: ${e.message}`, `${e.filename ?? ""}:${e.lineno ?? 0}:${e.colno ?? 0}\n${(e.error as { stack?: string } | undefined)?.stack ?? ""}`);
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    const r = e.reason as { message?: string; stack?: string } | undefined;
    term.error("app", `Unhandled promise rejection: ${r?.message ?? String(e.reason)}`, r?.stack);
  };
  deps.win?.addEventListener("error", onError as EventListener);
  deps.win?.addEventListener("unhandledrejection", onRejection as EventListener);
  return () => {
    offHub();
    offActions();
    deps.win?.removeEventListener("error", onError as EventListener);
    deps.win?.removeEventListener("unhandledrejection", onRejection as EventListener);
  };
}
