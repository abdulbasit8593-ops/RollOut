/**
 * The Terminal drawer (FP3-2): the app's debugging surface, a bottom drawer
 * on EVERY tab (the Terminal plugin's `shell-bottom` panel, mounted above the
 * shell bar that toggles it). Since the log bridge (`src/state/logBridge.ts`)
 * every command, event, run, plugin, setting and window error lands here, so
 * the FILTERS are the feature:
 *
 *   • LEVEL chips (All / Debug / Info / Warn / Error, with the error count)
 *   • TOPIC — what part of the app wrote it (api, generation, commands, runs,
 *     canvas, library, documents, studio, media, storage, plugins, workers,
 *     settings, app), derived from the tag; "API problems" = topic api + level warn
 *   • CHANNEL — the plugin that wrote it (the SDK stamps pluginId)
 *   • SEARCH — a substring over the text, the tag and the correlation ids
 *   every one a command (terminal.setLevel / setTopic / setChannel / setQuery)
 *
 * Per line: the copy button, "Copy for AI" on warnings and errors (entry +
 * last 5 actions + engine + version), the crosshair that shows the card on
 * the canvas; the detail (stacks, payloads) prints right under the line.
 * "Copy visible" copies the filtered lines. Autoscroll only while pinned to
 * the bottom. 2026-09-20: the body reads like a terminal — black, mono,
 * `time │ LEVEL │ tag │ text`, larger type (the user is on a 4K screen).
 */
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { BracketsCurlyIcon } from "@phosphor-icons/react/dist/csr/BracketsCurly";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { CopySimpleIcon } from "@phosphor-icons/react/dist/csr/CopySimple";
import { CrosshairIcon } from "@phosphor-icons/react/dist/csr/Crosshair";
import { SparkleIcon } from "@phosphor-icons/react/dist/csr/Sparkle";
import { TerminalWindowIcon } from "@phosphor-icons/react/dist/csr/TerminalWindow";
import { TrashSimpleIcon } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { ClipboardTextIcon } from "@phosphor-icons/react/dist/csr/ClipboardText";
import { channelsOf, formatEntry, TOPICS, useTerminal, visibleEntries, type TermEntry, type TermFilter } from "./store";
import { engineBanner } from "../gen-kit/engine";
import { useApp } from "../../state/appStore";
import { ActionsPanel } from "./ActionsPanel";
import { run } from "../../commands/ui";
import { commandBus } from "../../kernel/commands/bus";

/** Clipboard with WebView2-safe fallback. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

const FILTERS: { id: TermFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "debug", label: "Debug" },
  { id: "info", label: "Info" },
  { id: "warn", label: "Warn" },
  { id: "error", label: "Error" },
];

/** the level, padded to the column (pure) */
export function levelCol(level: string): string {
  return level.toUpperCase().padEnd(5, " ");
}
/** the tag, cut / padded to the column (pure) */
export function tagCol(tag: string, width = 10): string {
  return (tag.length > width ? tag.slice(0, width - 1) + "…" : tag).padEnd(width, " ");
}
/** the detail block indented under its line, every line marked (pure) */
export function detailBlock(detail: string): string {
  return detail
    .replace(/\s+$/, "")
    .split("\n")
    .map((l) => `             │      ${l}`)
    .join("\n");
}

/**
 * 2026-09-20: one entry = one text line, the way a terminal prints it —
 * `time │ LEVEL │ tag        │ text` — and its detail (a stack, a payload)
 * right under it, always, indented under the same bar: nothing to click open.
 * The copy / Copy-for-AI / crosshair buttons sit at the row's right edge on hover.
 */
function TermLine({ e }: { e: TermEntry }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async (ev: MouseEvent) => {
    ev.stopPropagation();
    if (await copyText(formatEntry(e))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }
  };

  // "Copy for AI": everything an agent needs to diagnose this line in one paste (Phase 3).
  const onCopyForAI = async (ev: MouseEvent) => {
    ev.stopPropagation();
    const payload = {
      entry: { ...e, formatted: formatEntry(e) },
      lastActions: commandBus.actionLog.entries().slice(-5),
      engine: engineBanner(),
      appVersion: __APP_VERSION__,
      when: new Date().toISOString(),
    };
    if (await copyText(JSON.stringify(payload, null, 2))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }
  };

  // A line that knows its node is a link: click → center that card on the canvas.
  const nodeId = e.ctx?.nodeId;
  const showNode = nodeId
    ? () => {
        if (window.getSelection()?.toString()) return; // the user is copying text, not navigating
        useApp.getState().setPendingFocus({ key: "id", value: nodeId });
        void run("view.set", { view: "canvas" });
      }
    : undefined;

  return (
    <div className={`term-line lv-${e.level}`}>
      <pre className="term-row">
        <span className="term-time">{e.time}</span>
        <span className="term-sep"> │ </span>
        <span className="term-level">{levelCol(e.level)}</span>
        <span className="term-sep"> │ </span>
        <span className="term-tag" title={`topic: ${e.topic}`}>{tagCol(e.tag)}</span>
        <span className="term-sep"> │ </span>
        {e.ctx?.pluginId && <span className="term-plugin">{e.ctx.pluginId} · </span>}
        <span className={`term-text${showNode ? " term-link" : ""}`} onClick={showNode} title={showNode ? "Show this card on the canvas" : undefined}>
          {e.text}
        </span>
      </pre>
      {e.detail && <pre className="term-detail">{detailBlock(e.detail)}</pre>}
      <span className="term-actions">
        {showNode && (
          <button className="term-copy always ico-btn" title="Show this card on the canvas" onClick={showNode}>
            <CrosshairIcon size={12} />
          </button>
        )}
        {(e.level === "error" || e.level === "warn") && (
          <button className="term-copy ai ico-btn" title="Copy for AI — entry + last 5 actions + engine + version as JSON" onClick={onCopyForAI}>
            <SparkleIcon size={12} weight="fill" />
          </button>
        )}
        <button className={`term-copy ico-btn ${e.level === "error" ? "always" : ""}`} title="Copy this entry (message + detail)" onClick={onCopy}>
          {copied ? <CheckIcon size={12} weight="bold" /> : <CopySimpleIcon size={12} />}
        </button>
      </span>
    </div>
  );
}

const HEIGHT_KEY = "terminal-h";
const DEFAULT_H = 260;
const MIN_H = 140;

export function TerminalPanel() {
  const open = useTerminal((s) => s.open);
  const entries = useTerminal((s) => s.entries);
  const filter = useTerminal((s) => s.filter);
  const channel = useTerminal((s) => s.channel);
  const topic = useTerminal((s) => s.topic);
  const query = useTerminal((s) => s.query);
  const [tab, setTab] = useState<"log" | "actions">("log");
  const [draft, setDraft] = useState(query);
  const [copiedAll, setCopiedAll] = useState(false);
  const actionCount = useSyncExternalStore(commandBus.actionLog.subscribe, () => commandBus.actionLog.entries().length, () => 0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const drag = useRef<{ y: number; h: number } | null>(null);
  const manualH = useApp((s) => s.inspectorW[HEIGHT_KEY] ?? null);

  const visible = visibleEntries({ entries, filter, channel, topic, query });
  const channels = channelsOf(entries);
  const errorCount = entries.reduce((n, e) => (e.level === "error" ? n + 1 : n), 0);

  // Announce where pixels come from, once per app session, in plain words.
  useEffect(() => {
    useTerminal.getState().push("info", "gen", engineBanner());
  }, []);

  // the search box commits after a pause — a filter per keystroke over 2500 lines is wasted work
  useEffect(() => {
    if (draft === query) return;
    const t = setTimeout(() => void run("terminal.setQuery", { query: draft }), 220);
    return () => clearTimeout(t);
  }, [draft, query]);
  useEffect(() => setDraft(query), [query]);

  // Autoscroll only while the user is pinned to the bottom.
  useEffect(() => {
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [visible.length, open]);

  if (!open) return null;
  const maxH = typeof window !== "undefined" ? Math.round(window.innerHeight * 0.7) : 600;
  const panelH = manualH != null ? Math.min(maxH, Math.max(MIN_H, manualH)) : DEFAULT_H;

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  const copyVisible = async () => {
    if (await copyText(visible.map(formatEntry).join("\n"))) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1200);
    }
  };
  const narrowed = filter !== "all" || topic !== "all" || channel !== "all" || query !== "";

  return (
    <section className="term-drawer" style={{ height: panelH }} aria-label="Terminal">
      <div
        className="drawer-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { y: e.clientY, h: panelH };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) useApp.getState().setInspectorW(HEIGHT_KEY, d.h + (d.y - e.clientY));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="term-head">
        <span className="term-title with-glyph">
          <TerminalWindowIcon size={13} /> Terminal
        </span>
        <em>
          {narrowed ? `${visible.length} of ${entries.length}` : entries.length}
        </em>
        <span className="grow" />
        <button className="chip-btn ico-btn" title="Copy every visible line (message + detail)" onClick={() => void copyVisible()}>
          {copiedAll ? <CheckIcon size={11} weight="bold" /> : <ClipboardTextIcon size={11} />} Copy visible
        </button>
        <button className="chip-btn ico-btn" title="Print the selected document's JSON" onClick={() => void run("docs.printJson", {})}>
          <BracketsCurlyIcon size={11} /> Doc JSON
        </button>
        <button className="icon-btn ico-btn" title="Clear" onClick={() => void run("terminal.clear", {})}>
          <TrashSimpleIcon size={12} />
        </button>
        <button className="icon-btn ico-btn" title="Close the Terminal (the bottom bar brings it back)" onClick={() => void run("terminal.toggle", { open: false })}>
          <XIcon size={12} />
        </button>
      </div>
      <div className="term-filters">
        {FILTERS.map((f) => (
          <button key={f.id} className={`term-chip ${filter === f.id ? "on" : ""} ${f.id === "error" && errorCount ? "has-err" : ""}`} onClick={() => void run("terminal.setLevel", { level: f.id })}>
            {f.label}
            {f.id === "error" && errorCount > 0 && <b>{errorCount}</b>}
          </button>
        ))}
        <select className="term-select term-topic" title="Only one part of the app (the topic is derived from each line's tag)" value={topic} onChange={(e) => void run("terminal.setTopic", { topic: e.target.value })}>
          <option value="all">all topics</option>
          {TOPICS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {(channels.length > 1 || channel !== "all") && (
          <select className="term-select term-channel" title="Only the lines of one plugin (the SDK stamps every line)" value={channel} onChange={(e) => void run("terminal.setChannel", { channel: e.target.value })}>
            <option value="all">all channels</option>
            {channels.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
        <input className="term-search" type="search" placeholder="search text · tag · run / node id" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setDraft("")} />
        {narrowed && (
          <button className="term-chip" title="Show everything again" onClick={() => void run("terminal.resetFilters", {})}>
            Reset
          </button>
        )}
        <span className="grow" />
        <button className={`term-chip actions-chip ${tab === "actions" ? "on" : ""}`} title="The kernel action log: every command, its source, duration and outcome (Phase 2)" onClick={() => setTab(tab === "actions" ? "log" : "actions")}>
          Actions
          {actionCount > 0 && <b>{actionCount}</b>}
        </button>
      </div>
      {tab === "actions" ? (
        <ActionsPanel />
      ) : (
        <div className="term-body" ref={bodyRef} onScroll={onScroll}>
          {visible.map((e) => (
            <TermLine key={e.id} e={e} />
          ))}
          {visible.length === 0 && <div className="term-empty">{entries.length === 0 ? "The app narrates its work here." : "No lines match these filters."}</div>}
        </div>
      )}
    </section>
  );
}
