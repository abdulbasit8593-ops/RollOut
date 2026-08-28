/**
 * The structure editor: the document's source as ONE ROW PER PARAGRAPH, each
 * with a live gutter badge showing exactly how the parser reads it —
 * "H1" header, "P1-L3" line (with "(+2)" when it sentence-splits), or
 * "unused". Rows soft-wrap (never a horizontal scrollbar); the badge plus a
 * colored left border make a wrapped row unambiguously ONE source line.
 * Enter splits a row at the caret (the "press Enter before HOOK 2" fix,
 * with instant feedback as the new row becomes its own header); Backspace
 * at a row's start merges it into the previous. Apply rebuilds the blocks.
 */
import { useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { useDocs } from "./docsStore";
import { autoStructure, classifyParas } from "./docsCore";
import type { DocEntry } from "./types";

const ROLE_TINT: Record<string, string> = {
  hookHeader: "hook",
  hooksList: "hook",
  hookLine: "hook line",
  paraHeader: "para",
  paraLine: "para line",
  unused: "unused",
};

function caretOffset(el: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === range.startContainer) return at + range.startOffset;
    at += node.textContent?.length ?? 0;
  }
  return range.startContainer === el ? at : null;
}

export function SourceEditor({ doc }: { doc: DocEntry }) {
  const open = useDocs((s) => s.sourceEditorOpen);
  const [rows, setRows] = useState<string[] | null>(null);
  const rowEls = useRef(new Map<number, HTMLElement>());
  const live = rows ?? doc.source;

  const classes = useMemo(() => classifyParas(live.map((text) => ({ text, strong: false }))), [live]);
  const summary = useMemo(() => {
    const auto = autoStructure(live.map((text) => ({ text, strong: false })));
    const hooks = auto.groups.filter((g) => g.kind === "hook").length;
    return {
      hooks,
      paragraphs: auto.groups.length - hooks,
      lines: auto.groups.reduce((n, g) => n + g.lines.length, 0),
    };
  }, [live]);

  if (!open) return null;
  const close = () => {
    setRows(null);
    useDocs.getState().setSourceEditorOpen(false);
  };

  const commitRow = (i: number, text: string) => {
    setRows((r) => {
      const next = [...(r ?? doc.source)];
      next[i] = text;
      return next;
    });
  };

  const focusRow = (row: number, offset: number) => {
    requestAnimationFrame(() => {
      const el = rowEls.current.get(row);
      if (!el) return;
      el.focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let at = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const len = node.textContent?.length ?? 0;
        if (at + len >= offset) {
          const range = document.createRange();
          range.setStart(node, Math.max(0, offset - at));
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          return;
        }
        at += len;
      }
    });
  };

  const onKeyDown = (i: number) => (e: React.KeyboardEvent) => {
    const el = rowEls.current.get(i);
    if (!el) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const at = caretOffset(el) ?? el.textContent?.length ?? 0;
      const text = el.textContent ?? "";
      const head = text.slice(0, at).trimEnd();
      const tail = text.slice(at).trimStart();
      setRows((r) => {
        const next = [...(r ?? doc.source)];
        next.splice(i, 1, head, tail);
        return next;
      });
      focusRow(i + 1, 0);
      return;
    }
    if (e.key === "Backspace" && caretOffset(el) === 0 && i > 0) {
      e.preventDefault();
      const text = el.textContent ?? "";
      setRows((r) => {
        const base = [...(r ?? doc.source)];
        const junction = base[i - 1].trimEnd().length;
        base[i - 1] = text ? `${base[i - 1].trimEnd()} ${text.trimStart()}` : base[i - 1];
        base.splice(i, 1);
        queueMicrotask(() => focusRow(i - 1, junction + (text ? 1 : 0)));
        return base;
      });
      return;
    }
    if (e.key === "Escape") close();
  };

  return (
    <div className="prp-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="prp-box se-box">
        <div className="prp-head">
          <span className="panel-title">Document structure</span>
          <span className="se-summary">
            reads as <em>{summary.hooks}</em> hooks · <em>{summary.paragraphs}</em> paragraphs · {summary.lines} lines
          </span>
          <span className="grow" />
          <button className="icon-btn" title="Close without applying" onClick={close}>
            <X size={14} />
          </button>
        </div>
        <div className="se-rows">
          {live.map((text, i) => {
            const c = classes[i];
            return (
              <div key={i} className={`se-row ${c?.role ?? "unused"}`}>
                <span className="se-badge" title={ROLE_TINT[c?.role ?? "unused"]}>
                  {c?.label ?? "—"}
                </span>
                <div
                  className="se-row-text"
                  contentEditable="plaintext-only"
                  suppressContentEditableWarning
                  spellCheck={false}
                  ref={(el) => {
                    if (el) rowEls.current.set(i, el);
                    else rowEls.current.delete(i);
                  }}
                  onBlur={(e) => commitRow(i, (e.target as HTMLElement).textContent ?? "")}
                  onInput={(e) => commitRow(i, (e.target as HTMLElement).textContent ?? "")}
                  onKeyDown={onKeyDown(i)}
                >
                  {text}
                </div>
              </div>
            );
          })}
        </div>
        <div className="se-foot">
          <span className="lib-note">
            Enter splits a row (put a glued "HOOK 2 …" on its own line and watch the badge change) · Backspace at a
            row's start merges up · Apply rebuilds every block (marks and frames reset).
          </span>
          <button
            className="panel-btn accent"
            onClick={() => {
              useDocs.getState().reparseSource(doc.id, live.join("\n"));
              close();
            }}
          >
            <Check size={13} /> Apply & restructure
          </button>
        </div>
      </div>
    </div>
  );
}
