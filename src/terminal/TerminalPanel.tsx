/**
 * The terminal, relocated: a right-docked panel (a real flex sibling of the
 * canvas, like the embedded library) toggled by the Terminal icon in the
 * tools rail. Open by default — this is the app's debugging surface:
 *
 *   • the ENGINE chip in the header shows — and toggles — where pixels come
 *     from: FlowPilot (live Google Flow jobs) vs Placeholder (fake local
 *     gradients). No more guessing which one answered a Run click.
 *   • level filter chips (All/Debug/Info/Warn/Error) with an error count
 *   • a COPY button on every entry — errors copy message + full detail
 *   • entries with a payload (request/response JSON, stacks) get a "detail"
 *     expander, docs.html-dashboard style
 *   • autoscroll only while pinned to the bottom
 * "Doc JSON" (print the selected document) survives from the old drawer.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { Braces, Check, ChevronDown, ChevronRight, Copy, Crosshair, Sparkles, Trash2 } from "lucide-react";
import { formatEntry, useTerminal, type TermEntry, type TermFilter } from "./terminalStore";
import { engineBanner, getEngineMode, setEngineMode } from "../gen/engine";
import { useApp } from "../state/appStore";
import { useDocs } from "../docs/docsStore";
import { documentJson } from "../docs/docsCore";
import { ActionsPanel } from "./ActionsPanel";
import { run } from "../commands/ui";
import { commandBus } from "../kernel/commands/bus";

/** Clipboard with WebView2-safe fallback. */
async function copyText(text: string): Promise<boolean> {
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

function TermLine({ e }: { e: TermEntry }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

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
      <div className="term-line-head">
        <span className="term-time">{e.time}</span>
        <span className="term-level">{e.level.toUpperCase()}</span>
        <span className="term-tag">[{e.tag}]</span>
        <span className="grow" />
        {showNode && (
          <button className="term-copy always" title="Show this card on the canvas" onClick={showNode}>
            <Crosshair size={11} />
          </button>
        )}
        {(e.level === "error" || e.level === "warn") && (
          <button className="term-copy ai" title="Copy for AI — entry + last 5 actions + engine + version as JSON" onClick={onCopyForAI}>
            <Sparkles size={11} />
          </button>
        )}
        <button
          className={`term-copy ${e.level === "error" ? "always" : ""}`}
          title="Copy this entry (message + detail)"
          onClick={onCopy}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
        </button>
      </div>
      <div className="term-msg">
        <pre className={showNode ? "term-link" : undefined} onClick={showNode} title={showNode ? "Show this card on the canvas" : undefined}>
          {e.text}
        </pre>
        {e.detail && (
          <button className="term-detail-toggle" onClick={() => setExpanded((x) => !x)}>
            {expanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />} detail
          </button>
        )}
        {e.detail && expanded && <pre className="term-detail">{e.detail}</pre>}
      </div>
    </div>
  );
}

/** Header chip: which engine answers Run clicks. Click to switch. */
function EngineChip() {
  // subscribe to entries so the chip re-reads the mode after setEngineMode
  // logs its banner (the mode itself lives outside React state)
  useTerminal((s) => s.entries.length);
  const mode = getEngineMode();
  const flow = mode === "flow";
  return (
    <button
      className={`term-engine ${flow ? "flow" : "fake"}`}
      title={engineBanner()}
      onClick={() => {
        const next = flow ? "placeholder" : "flow";
        setEngineMode(next);
        useApp.getState().toast(next === "flow" ? "Engine: FlowPilot (live)" : "Engine: placeholder (fake, free)");
      }}
    >
      {flow ? "FlowPilot" : "Placeholder"}
    </button>
  );
}

export function TerminalPanel() {
  const open = useTerminal((s) => s.open);
  const entries = useTerminal((s) => s.entries);
  const filter = useTerminal((s) => s.filter);
  const [tab, setTab] = useState<"log" | "actions">("log");
  const actionCount = useSyncExternalStore(commandBus.actionLog.subscribe, () => commandBus.actionLog.entries().length, () => 0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const manualW = useApp((s) => s.inspectorW["terminal"] ?? null);

  const visible = filter === "all" ? entries : entries.filter((e) => e.level === filter);
  const errorCount = entries.reduce((n, e) => (e.level === "error" ? n + 1 : n), 0);

  // Announce where pixels come from, once per app session, in plain words.
  useEffect(() => {
    useTerminal.getState().push("info", "gen", engineBanner());
  }, []);

  // Autoscroll only while the user is pinned to the bottom.
  useEffect(() => {
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [visible.length, open]);

  if (!open) return null;
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.6), Math.max(280, manualW)) : 360;

  const onScroll = () => {
    const el = bodyRef.current;
    if (!el) return;
    pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  };

  const printDocJson = () => {
    const s = useDocs.getState();
    const doc = s.selectedId ? s.docs[s.selectedId] : undefined;
    if (!doc) return useTerminal.getState().push("warn", "json", "no document selected");
    useTerminal.getState().push("info", "json", `document "${doc.name}" ↓\n${JSON.stringify(documentJson(doc), null, 2)}`);
  };

  return (
    <aside className="term-side" style={{ width: panelW }}>
      <div
        className="panel-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: panelW };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) useApp.getState().setInspectorW("terminal", d.w + (d.x - e.clientX));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="term-head">
        <span className="term-title">Terminal</span>
        <em>{entries.length}</em>
        <EngineChip />
        <span className="grow" />
        <button
          className="chip-btn"
          title="Print the selected document's JSON"
          onClick={printDocJson}
        >
          <Braces size={11} /> Doc JSON
        </button>
        <button
          className="icon-btn"
          title="Clear"
          onClick={() => useTerminal.getState().clear()}
        >
          <Trash2 size={12} />
        </button>
      </div>
      <div className="term-filters">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            className={`term-chip ${filter === f.id ? "on" : ""} ${f.id === "error" && errorCount ? "has-err" : ""}`}
            onClick={() => useTerminal.getState().setFilter(f.id)}
          >
            {f.label}
            {f.id === "error" && errorCount > 0 && <b>{errorCount}</b>}
          </button>
        ))}
        <button
          className={`term-chip actions-chip ${tab === "actions" ? "on" : ""}`}
          title="The kernel action log: every command, its source, duration and outcome (Phase 2)"
          onClick={() => setTab(tab === "actions" ? "log" : "actions")}
        >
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
          {visible.length === 0 && (
            <div className="term-empty">
              {entries.length === 0 ? "The app will narrate its work here." : "No entries at this level."}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
