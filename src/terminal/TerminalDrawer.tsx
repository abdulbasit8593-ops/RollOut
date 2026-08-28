/**
 * The bottom terminal drawer, rebuilt debug-first:
 *   • level filter chips (All / Debug / Info / Warn / Error) with counts
 *   • a COPY button on every entry — errors copy message + full detail
 *   • error/warn entries with a payload get a "detail" expander
 *   • red unseen-error badge on the collapsed bar
 *   • autoscroll only while pinned to the bottom (scrolling up holds still)
 * "Doc JSON" (print the selected document) survives from the old drawer.
 */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Braces, Check, ChevronDown, ChevronRight, ChevronUp, Copy, Trash2 } from "lucide-react";
import { formatEntry, useTerminal, type TermEntry, type TermFilter } from "./terminalStore";
import { useDocs } from "../docs/docsStore";
import { documentJson } from "../docs/docsCore";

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

  return (
    <div className={`term-line lv-${e.level}`}>
      <span className="term-time">{e.time}</span>
      <span className="term-level">{e.level.toUpperCase()}</span>
      <span className="term-tag">[{e.tag}]</span>
      <div className="term-msg">
        <pre>{e.text}</pre>
        {e.detail && (
          <button className="term-detail-toggle" onClick={() => setExpanded((x) => !x)}>
            {expanded ? <ChevronDown size={10} /> : <ChevronRight size={10} />} detail
          </button>
        )}
        {e.detail && expanded && <pre className="term-detail">{e.detail}</pre>}
      </div>
      <button
        className={`term-copy ${e.level === "error" ? "always" : ""}`}
        title="Copy this entry (message + detail)"
        onClick={onCopy}
      >
        {copied ? <Check size={11} /> : <Copy size={11} />}
      </button>
    </div>
  );
}

export function TerminalDrawer() {
  const open = useTerminal((s) => s.open);
  const entries = useTerminal((s) => s.entries);
  const filter = useTerminal((s) => s.filter);
  const unseenErrors = useTerminal((s) => s.unseenErrors);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  const visible = filter === "all" ? entries : entries.filter((e) => e.level === filter);
  const errorCount = entries.reduce((n, e) => (e.level === "error" ? n + 1 : n), 0);

  // Autoscroll only while the user is pinned to the bottom.
  useEffect(() => {
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [visible.length, open]);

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
    <div className={`term ${open ? "open" : ""}`}>
      <div className="term-bar" onClick={() => useTerminal.getState().toggle()}>
        {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        <span className="term-title">Terminal</span>
        <em>{entries.length}</em>
        {!open && unseenErrors > 0 && <span className="term-badge">{unseenErrors}</span>}
        <span className="grow" />
        {open && (
          <>
            <div className="term-filters" onClick={(e) => e.stopPropagation()}>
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
            </div>
            <button
              className="chip-btn"
              title="Print the selected document's JSON"
              onClick={(e) => {
                e.stopPropagation();
                printDocJson();
              }}
            >
              <Braces size={11} /> Doc JSON
            </button>
            <button
              className="icon-btn"
              title="Clear"
              onClick={(e) => {
                e.stopPropagation();
                useTerminal.getState().clear();
              }}
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
      {open && (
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
    </div>
  );
}
