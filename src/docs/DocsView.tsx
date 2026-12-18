/**
 * The Documents tab, editor edition:
 *
 *   icon rail       upload + one icon per document + the source-editor icon
 *                   at the very bottom (right-click a doc icon to delete)
 *   sections        Hooks and Paragraphs render apart; each block is its own
 *                   card, each line its own visually separated row that
 *                   highlights while you work in it
 *   editable lines  the text IS the editor: type anywhere; Backspace at the
 *                   start merges into the previous line, Delete at the end
 *                   pulls the next line up, Enter splits at the caret.
 *                   B-roll marks re-find their words after every edit.
 *   frames          big 9:16 cards with the name BELOW; double-click opens
 *                   the zoomable previewer
 *   mini Library    docked on the right — click a b-roll block, then click
 *                   a clip to assign it; double-click a clip to preview
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  Braces,
  ChevronDown,
  ChevronRight,
  Copy,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Workflow,
  X,
  BookOpen,
} from "lucide-react";
import { useLibraryAccess, type LibraryAccess } from "../state/libraryAccess"; // FP1-6: the Library is a plugin — Documents reaches it through the seam
import { ToolsRail } from "../canvas/ToolsRail";
import { useApp } from "../state/appStore";
import { dispatch } from "../kernel/commands/bus";
import { hasCommand, run } from "../commands/ui"; // FP2-2: every Documents action is a docs.* command (I18)
import { CardMedia } from "../media/card/CardMedia";
import { cardMediaFrom } from "../media/card/cardMediaOf";
import { PRIORITY } from "../kernel/media/scheduler";
import { log } from "../plugins/terminal/store";
import { useProjects } from "../projects/projectsStore";
import { TextEditor } from "./TextEditor";
import { KitBriefView } from "./KitBriefView";
import { useDocs } from "./docsStore";
import {
  buildIndexes,
  copyString,
  lineJson,
  lineSegments,
  lineWordCount,
  wordLevel,
  linePrompt,
} from "./docsCore";
import { MODEL_DURATIONS, type BrollMark, type DocEntry, type DocGroup, type DocLine } from "./types";

/* ------------------------------ caret helpers ------------------------------ */

function caretOffsetIn(el: HTMLElement): number | null {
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

function setCaretAt(el: HTMLElement, offset: number): void {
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
  el.focus();
}

/**
 * A text field that commits through a COMMAND (FP2-2): the draft is local
 * while typing, the command fires after a pause or on blur — never per
 * keystroke (one action-log row per edit, not per letter).
 */
function useDraft(value: string, commit: (v: string) => void, delay = 400) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setDraft(value), [value]);
  const onChange = (v: string) => {
    setDraft(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (v !== value) commit(v);
    }, delay);
  };
  const flush = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (draft !== value) commit(draft);
  };
  return { draft, onChange, flush };
}

/** Single-click vs double-click without firing both (230ms window). */
function useClickDouble(single: () => void, double: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  return {
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        single();
      }, 230);
    },
    onDoubleClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      double();
    },
  };
}

/** group id → element, for scroll-to-block navigation */
const groupEls = new Map<string, HTMLElement>();

/* ------------------------------ navigator sidebar -------------------------- */

function NavSection({
  icon,
  title,
  count,
  action,
  children,
  defaultOpen = true,
}: {
  icon: React.ReactNode;
  title: string;
  count?: number;
  action?: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="nav-section">
      <div className="nav-head" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {icon}
        <span className="grow ell">{title}</span>
        {count != null && <em>{count}</em>}
        {action}
      </div>
      {open && <div className="nav-body">{children}</div>}
    </div>
  );
}

function StructurePanel({
  doc,
  labels,
  hookGroups,
  paraGroups,
}: {
  doc: DocEntry;
  labels: Map<string, string>;
  hookGroups: DocGroup[];
  paraGroups: DocGroup[];
}) {
  const [tab, setTab] = useState<"structure" | "brolls">("structure");
  const focused = useDocs((s) => s.focusedGroupId);
  const activeB = useDocs((s) => s.activeBroll);

  const brolls = useMemo(() => {
    const out: { lineId: string; markId: string; text: string; hasClip: boolean; group: string }[] = [];
    for (const g of doc.groups)
      for (const l of g.lines)
        for (const m of l.brolls)
          out.push({ lineId: l.id, markId: m.id, text: m.text, hasClip: Boolean(m.clip), group: labels.get(g.id) ?? "" });
    return out;
  }, [doc, labels]);

  return (
    <div className="nav-section">
      <div className="nav-tabs">
        <button className={tab === "structure" ? "on" : ""} onClick={() => setTab("structure")}>
          Structure
        </button>
        <button className={tab === "brolls" ? "on" : ""} onClick={() => setTab("brolls")}>
          B-Rolls <em>{brolls.length}</em>
        </button>
      </div>
      {tab === "structure" ? (
        <div className="nav-body">
          <div className="nav-sub">Hooks <em>{hookGroups.length}</em></div>
          {hookGroups.map((g) => (
            <div key={g.id} className={`nav-row deep ${focused === g.id ? "on" : ""}`} onClick={() => void run("docs.focusGroup", { groupId: g.id })}>
              <span className="doc-idx">{labels.get(g.id)}</span>
              <span className="ell nav-preview">{g.lines[0]?.text ?? "(empty)"}</span>
            </div>
          ))}
          <button className="nav-add" onClick={() => void run("docs.addGroup", { docId: doc.id, kind: "hook" })}>
            <Plus size={11} /> Hook
          </button>
          <div className="nav-sub">Paragraphs <em>{paraGroups.length}</em></div>
          {paraGroups.map((g) => (
            <div key={g.id} className={`nav-row deep ${focused === g.id ? "on" : ""}`} onClick={() => void run("docs.focusGroup", { groupId: g.id })}>
              <span className="doc-idx">{labels.get(g.id)}</span>
              <span className="ell nav-preview">{g.lines[0]?.text ?? "(empty)"}</span>
            </div>
          ))}
          <button className="nav-add" onClick={() => void run("docs.addGroup", { docId: doc.id, kind: "paragraph" })}>
            <Plus size={11} /> Paragraph
          </button>
        </div>
      ) : (
        <div className="nav-body">
          {brolls.map((b, i) => (
            <div
              key={b.markId}
              className={`nav-row deep ${activeB?.markId === b.markId ? "on" : ""}`}
              title="Jump to this b-roll and make it the Library target"
              onClick={() => void run("docs.setActiveBroll", { lineId: b.lineId, markId: b.markId })}
            >
              <span className="doc-broll-order">{i + 1}</span>
              <span className="ell nav-preview">{b.text}</span>
              <span className={`nav-clipdot ${b.hasClip ? "set" : ""}`} title={b.hasClip ? "Clip assigned" : "No clip yet"} />
            </div>
          ))}
          {brolls.length === 0 && <div className="nav-note">mark words in a line to create b-rolls</div>}
        </div>
      )}
    </div>
  );
}

function DocNav({ doc }: { doc: DocEntry | undefined }) {
  const docView = useDocs((s) => s.docView);
  const labels = useMemo(() => {
    if (!doc) return new Map<string, string>();
    let h = 0;
    let p = 0;
    return new Map(
      doc.groups.map((g) => {
        const tag = g.kind === "hook" ? `H${++h}` : `P${++p}`;
        return [g.id, g.label && g.label !== tag ? `${tag} · ${g.label}` : tag];
      }),
    );
  }, [doc]);

  const hookGroups = doc?.groups.filter((g) => g.kind === "hook") ?? [];
  const paraGroups = doc?.groups.filter((g) => g.kind === "paragraph") ?? [];

  return (
    <aside className="doc-nav">
      {doc && (
        <NavSection
          icon={<BookMarked size={13} />}
          title="Master prompts"
          count={doc.masterPrompts.length}
          action={
            <button
              className="nav-mini"
              title="Add a master prompt"
              onClick={(e) => {
                e.stopPropagation();
                void run("docs.addMasterPrompt", { docId: doc.id });
              }}
            >
              <Plus size={12} />
            </button>
          }
        >
          {doc.masterPrompts.map((mp) => (
            <div
              key={mp.id}
              className={`nav-row ${docView.kind === "masterPrompt" && docView.id === mp.id ? "on" : ""}`}
              onClick={() => useDocs.getState().setDocView({ kind: "masterPrompt", id: mp.id })}
            >
              <span className="ell">{mp.name}</span>
              <button
                className="nav-mini danger"
                title="Delete"
                onClick={(e) => {
                  e.stopPropagation();
                  void run("docs.deleteMasterPrompt", { docId: doc.id, mpId: mp.id });
                }}
              >
                <Trash2 size={11} />
              </button>
            </div>
          ))}
          {doc.masterPrompts.length === 0 && <div className="nav-note">none yet — press +</div>}
        </NavSection>
      )}

      {doc && <StructurePanel doc={doc} labels={labels} hookGroups={hookGroups} paraGroups={paraGroups} />}


      <div className="grow" />
      <button className="nav-upload" title="Upload a .docx / .txt" onClick={() => void useDocs.getState().uploadDocument()}>
        <Upload size={14} /> Upload document
      </button>
    </aside>
  );
}

/* -------------------------------- frame cards ------------------------------ */


/* -------------------------------- extras menu ------------------------------ */

function ExtraMenu({ docId, lineId, side }: { docId: string; lineId: string; side: "left" | "right" }) {
  const options = useDocs((s) => s.extras[side]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);
  return (
    <span className="extra-menu" ref={ref} contentEditable={false}>
      <button className="extra-add" title={`Add ${side} extra words (lists live in Settings)`} onClick={() => setOpen((v) => !v)}>
        <Plus size={10} />
      </button>
      {open && (
        <span className="extra-pop">
          {options.map((w) => (
            <button
              key={w}
              onClick={() => {
                void run("docs.addExtra", { docId, lineId, side, word: w });
                setOpen(false);
              }}
            >
              {w}
            </button>
          ))}
          {options.length === 0 && <em>Empty — add options in Settings</em>}
        </span>
      )}
    </span>
  );
}

/* -------------------------------- line block ------------------------------- */

function LineBlock({
  doc,
  group,
  line,
  indexFull,
}: {
  doc: DocEntry;
  group: DocGroup;
  line: DocLine;
  indexFull: string;
}) {
  const toast = useApp((s) => s.toast);
  const active = useDocs((s) => s.activeLineId === line.id);
  const caretTo = useDocs((s) => s.caretTo);
  const textRef = useRef<HTMLDivElement>(null);
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [nonce, setNonce] = useState(0);
  const [markAsk, setMarkAsk] = useState<{ x: number; y: number; start: number; end: number } | null>(null);

  const words = lineWordCount(line);
  const level = wordLevel(words, doc.wordMin, doc.wordMax);
  const lineNav = useDocs((s) => s.lineNav);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lineNav !== line.id) return;
    useDocs.getState().consumeLineNav();
    requestAnimationFrame(() => {
      const el = rootRef.current;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1300);
    });
  }, [lineNav, line.id]);

  // caret restoration after merges/splits (the element may have just remounted)
  useEffect(() => {
    if (caretTo?.lineId !== line.id) return;
    const c = useDocs.getState().consumeCaret();
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (el && c) {
        el.focus();
        setCaretAt(el, Math.min(c.offset, el.textContent?.length ?? 0));
      }
    });
  }, [caretTo, line.id, nonce]);

  const commitNow = () => {
    const el = textRef.current;
    if (!el) return;
    const t = (el.textContent ?? "").replace(/\u00a0/g, " ");
    if (t !== line.text) void run("docs.setLineText", { docId: doc.id, lineId: line.id, text: t });
  };
  const commitSoon = () => {
    if (commitTimer.current) clearTimeout(commitTimer.current);
    commitTimer.current = setTimeout(commitNow, 350);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = textRef.current!;
    if (e.key === "Escape") {
      el.blur();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      commitNow();
      const at = caretOffsetIn(el);
      if (at != null) void run("docs.splitLine", { docId: doc.id, lineId: line.id, offset: at });
      setNonce((n) => n + 1);
      return;
    }
    if (e.key === "Backspace" && caretOffsetIn(el) === 0) {
      e.preventDefault();
      commitNow();
      if (group.lines[0]?.id !== line.id) void run("docs.mergeLine", { docId: doc.id, lineId: line.id, direction: "up" });
      setNonce((n) => n + 1);
      return;
    }
    if (e.key === "Delete" && caretOffsetIn(el) === (el.textContent?.length ?? 0)) {
      e.preventDefault();
      commitNow();
      if (group.lines[group.lines.length - 1]?.id !== line.id) void run("docs.mergeLine", { docId: doc.id, lineId: line.id, direction: "down" });
      setNonce((n) => n + 1);
      return;
    }
  };

  // selection → mark-as-b-roll (commit first so offsets match the store)
  const onMouseUp = () => {
    const el = textRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.isCollapsed) return setMarkAsk(null);
    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return setMarkAsk(null);
    commitNow();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let at = 0;
    let start = -1;
    let end = -1;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const len = node.textContent?.length ?? 0;
      if (node === range.startContainer) start = at + range.startOffset;
      if (node === range.endContainer) end = at + range.endOffset;
      at += len;
    }
    if (start < 0 || end < 0 || start === end) return setMarkAsk(null);
    const rect = range.getBoundingClientRect();
    setMarkAsk({ x: rect.left + rect.width / 2, y: rect.top, start: Math.min(start, end), end: Math.max(start, end) });
  };

  return (
    <div ref={rootRef} className={`doc-line ${active ? "active" : ""}`} onClick={() => useDocs.getState().setActiveLine(line.id)}>
      <div className="doc-line-top">
        <span className="doc-idx" title="Index — Hook/Paragraph number · Line number">{indexFull}</span>
        <span
          className={`doc-words ${level}`}
          title={`${words} words — green inside ${doc.wordMin}–${doc.wordMax}, yellow below, red above`}
        >
          {words}w
        </span>
        <div className="doc-text">
          {line.leftExtras.map((w, i) => (
            <span key={`l${i}`} className="doc-extra" title="Left extra — click to remove" onClick={() => void run("docs.removeExtra", { docId: doc.id, lineId: line.id, side: "left", at: i })}>
              {w}
            </span>
          ))}
          <ExtraMenu docId={doc.id} lineId={line.id} side="left" />
          <div
            key={`${line.id}:${nonce}`}
            ref={textRef}
            className="doc-text-core"
            contentEditable="plaintext-only"
            suppressContentEditableWarning
            spellCheck={false}
            onFocus={() => useDocs.getState().setActiveLine(line.id)}
            onInput={commitSoon}
            onBlur={() => {
              commitNow();
              setNonce((n) => n + 1); // remount with clean, re-found marks
            }}
            onKeyDown={onKeyDown}
            onMouseUp={onMouseUp}
          >
            {lineSegments(line).map((seg, i) =>
              seg.mark ? (
                <span
                  key={i}
                  className="doc-mark"
                  title="B-roll — click to remove (when not editing)"
                  onClick={(e) => {
                    if (document.activeElement === textRef.current) return; // caret placement wins while editing
                    e.stopPropagation();
                    void run("docs.unmarkBroll", { docId: doc.id, lineId: line.id, markId: seg.mark!.id });
                  }}
                >
                  {seg.text}
                </span>
              ) : (
                <span key={i}>{seg.text}</span>
              ),
            )}
          </div>
          <ExtraMenu docId={doc.id} lineId={line.id} side="right" />
          {line.rightExtras.map((w, i) => (
            <span key={`r${i}`} className="doc-extra" title="Right extra — click to remove" onClick={() => void run("docs.removeExtra", { docId: doc.id, lineId: line.id, side: "right", at: i })}>
              {w}
            </span>
          ))}
        </div>
        <button
          className="icon-btn"
          title={`Copy "${indexFull} - …"`}
          onClick={() => {
            void navigator.clipboard.writeText(copyString({ full: indexFull } as never, line));
            toast("Copied");
          }}
        >
          <Copy size={12} />
        </button>
        <button
          className="icon-btn"
          title="Copy this line's JSON"
          onClick={() => {
            const indexes = buildIndexes(doc.groups);
            void navigator.clipboard.writeText(JSON.stringify(lineJson(indexes.get(line.id)!, group.kind, line, doc.masterPrompts[0]), null, 2));
            toast("JSON copied");
          }}
        >
          <Braces size={12} />
        </button>
        <button className="icon-btn" title="Delete line" onClick={() => void run("docs.deleteLine", { docId: doc.id, lineId: line.id })}>
          <Trash2 size={12} />
        </button>
      </div>

      <div className="doc-line-meta">
        <span className="grow" />
        <button className="chip-btn" title="Cycle duration" onClick={() => { const o = MODEL_DURATIONS[line.model]; void run("docs.setLineDuration", { docId: doc.id, lineId: line.id, durationSec: o[(o.indexOf(line.durationSec) + 1) % o.length] ?? o[0] }); }}>
          {line.durationSec}s
        </button>
        <button className="chip-btn" title="Toggle model" onClick={() => void run("docs.setLineModel", { docId: doc.id, lineId: line.id, model: line.model === "veo-3.1" ? "omni" : "veo-3.1" })}>
          {line.model === "veo-3.1" ? "Veo 3.1" : "Omni"}
        </button>
      </div>

      {line.brolls.length > 0 && (
        <div className="doc-brolls">
          {line.brolls.map((mark, i) => (
            <BrollRow key={mark.id} doc={doc} line={line} mark={mark} order={i + 1} />
          ))}
        </div>
      )}

      {markAsk && (
        <button
          className="doc-mark-ask"
          style={{ left: markAsk.x, top: markAsk.y - 34 }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            void run("docs.markBroll", { docId: doc.id, lineId: line.id, start: markAsk.start, end: markAsk.end });
            setMarkAsk(null);
            setNonce((n) => n + 1);
            window.getSelection()?.removeAllRanges();
          }}
        >
          Mark as B-Roll
        </button>
      )}
    </div>
  );
}

/** the assigned clip card's long edge in CSS px (88 × 156 in the stylesheet: the thumbnail tier) */
const CLIP_CARD_EDGE = 156;

/** the card remounts when the Library plugin comes or goes: the seam's empty `useItemSrc` calls no hooks while the plugin's does, and React forbids a hook count that changes between renders (review round) */
function ClipCard(props: { mark: BrollMark; lineId: string }) {
  const lib = useLibraryAccess();
  return <ClipCardBody key={lib.present ? "plugin" : "empty"} lib={lib} {...props} />;
}

function ClipCardBody({ lib, mark, lineId }: { lib: LibraryAccess; mark: BrollMark; lineId: string }) {
  const items = lib.store((s) => s.items);
  const roots = lib.store((s) => s.roots);
  const [hover, setHover] = useState(false);
  const item = mark.clip ? items[mark.clip.itemId] : undefined;
  const kind = item?.mediaKind ?? "video";
  // the card media standard, built from the Library item: its STORED picture at the thumbnail tier (the poster, or an
  // image's own stored bytes), the clip on hover over the kept picture in the Documents' own video slot
  const pictureKey = mark.clip?.posterKey ?? item?.posterKey ?? (kind === "image" ? item?.mediaBlobKey : undefined);
  // lazily, and only when hovered — or for an image the Library has not pictured yet (the file itself) (G9 / rule 5)
  const liveSrc = lib.useItemSrc(hover || (!pictureKey && kind === "image") ? item : undefined, roots);
  const source = useMemo(
    () => cardMediaFrom({ kind, handle: hover && liveSrc && kind === "video" ? { src: "ephemeral", url: liveSrc } : null, posterKey: pictureKey, avgColor: "var(--bg-deep)", width: item?.width, height: item?.height }),
    [kind, hover, liveSrc, pictureKey, item?.width, item?.height],
  );
  const owner = `docs.card:${mark.id}:${useId()}`;
  const handlers = useClickDouble(
    () => {
      const active = useDocs.getState().activeBroll;
      void run("docs.setActiveBroll", active?.markId === mark.id ? { lineId: null } : { lineId, markId: mark.id });
    },
    () => {
      if (mark.clip) useDocs.getState().openLibPlayer(mark.clip.itemId);
    },
  );
  return (
    <span
      className="doc-clip-card"
      title="The assigned b-roll — double-click to preview"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      {...handlers}
    >
      {!pictureKey && kind === "image" && liveSrc ? (
        <img src={liveSrc} alt="" />
      ) : (
        <CardMedia nodeId={mark.clip?.itemId ?? mark.id} owner={owner} source={source} cssLongEdge={CLIP_CARD_EDGE} zoomAware={false} priority={PRIORITY.visible} hovered={hover} surface="docs.card" />
      )}
      <button
        className="frame-x"
        title="Clear clip"
        onClick={(e) => {
          e.stopPropagation();
          void run("docs.assignClip", { lineId, markId: mark.id, itemId: null });
        }}
      >
        <X size={10} />
      </button>
    </span>
  );
}

function BrollRow({ doc, line, mark, order }: { doc: DocEntry; line: DocLine; mark: BrollMark; order: number }) {
  const activeB = useDocs((s) => s.activeBroll);
  const isActive = activeB?.markId === mark.id;
  return (
    <div
      className={`doc-broll ${isActive ? "active" : ""}`}
      title="Click to make this the target for the Library panel"
      onClick={(e) => {
        e.stopPropagation();
        void run("docs.setActiveBroll", isActive ? { lineId: null } : { lineId: line.id, markId: mark.id });
      }}
    >
      <span className="doc-broll-order">{order}</span>
      <span className="doc-broll-text ell" title={mark.text}>
        {mark.text}
      </span>
      {mark.clip ? (
        <ClipCard mark={mark} lineId={line.id} />
      ) : (
        <span className="doc-clip empty">{isActive ? "← pick a clip in the Library panel" : "no clip yet"}</span>
      )}
      <button
        className="icon-btn"
        title="Remove b-roll"
        onClick={(e) => {
          e.stopPropagation();
          void run("docs.unmarkBroll", { docId: doc.id, lineId: line.id, markId: mark.id });
        }}
      >
        <X size={11} />
      </button>
    </div>
  );
}

/* --------------------------------- sections -------------------------------- */

function GroupCard({ doc, group, label }: { doc: DocEntry; group: DocGroup; label: string }) {
  const [draft, setDraft] = useState("");
  const indexes = buildIndexes(doc.groups);
  return (
    <div
      className="doc-group"
      ref={(el) => {
        if (el) groupEls.set(group.id, el);
        else groupEls.delete(group.id);
      }}
    >
      <div className="doc-group-head">
        <span className="doc-idx big">{label}</span>
        <span className="doc-group-kind">{group.kind}</span>
        <em>
          {group.lines.length} line{group.lines.length === 1 ? "" : "s"}
        </em>
        <span className="grow" />
        <button className="icon-btn" title="Delete block" onClick={() => void run("docs.deleteGroup", { docId: doc.id, groupId: group.id })}>
          <Trash2 size={12} />
        </button>
      </div>
      {group.lines.map((line) => (
        <LineBlock key={line.id} doc={doc} group={group} line={line} indexFull={indexes.get(line.id)!.full} />
      ))}
      <input
        className="meta-input doc-addline"
        placeholder="Type a line and press Enter…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (draft.trim()) void run("docs.addLine", { docId: doc.id, groupId: group.id, text: draft });
            setDraft("");
          }
        }}
      />
    </div>
  );
}

/* ------------------------------ word slider -------------------------------- */

function WordSlider({ doc }: { doc: DocEntry }) {
  const MAX = 40;
  // FP2-2: the live values are local while the thumb moves; ONE docs.setWordRange lands when it stops (I19's shape — no store write per pixel)
  const [live, setLive] = useState<{ wordMin: number; wordMax: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wordMin = live?.wordMin ?? doc.wordMin;
  const wordMax = live?.wordMax ?? doc.wordMax;
  const set = (patch: Partial<{ wordMin: number; wordMax: number }>) => {
    const next = { wordMin, wordMax, ...patch };
    setLive(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setLive(null);
      if (next.wordMin !== doc.wordMin || next.wordMax !== doc.wordMax) void run("docs.setWordRange", { docId: doc.id, ...next });
    }, 250);
  };
  return (
    <div className="doc-slider" title="Word ranges — green inside, yellow below, red above">
      <span className="doc-slider-label">
        Words <em className="ylw">{wordMin}</em>–<em className="red">{wordMax}</em>
      </span>
      <div className="dual-range">
        <div className="dual-fill" style={{ left: `${(wordMin / MAX) * 100}%`, right: `${100 - (wordMax / MAX) * 100}%` }} />
        <input type="range" min={1} max={MAX} value={wordMin} onChange={(e) => set({ wordMin: Math.min(Number(e.target.value), wordMax - 1) })} />
        <input type="range" min={1} max={MAX} value={wordMax} onChange={(e) => set({ wordMax: Math.max(Number(e.target.value), wordMin + 1) })} />
      </div>
    </div>
  );
}

/* ------------------------------- mini library ------------------------------ */


/** The big b-roll player, docked INSIDE the library panel (not an overlay):
 *  back returns to the grid; one click assigns to the active b-roll. */



/* ---------------------------------- editor --------------------------------- */

function MasterPromptEditor({ doc, mpId }: { doc: DocEntry; mpId: string }) {
  const mp = doc.masterPrompts.find((m) => m.id === mpId);
  const toast = useApp((s) => s.toast);
  const nameDraft = useDraft(mp?.name ?? "", (name) => name.trim() && void run("docs.setMasterPrompt", { docId: doc.id, mpId, patch: { name: name.trim() } }));
  const textDraft = useDraft(mp?.text ?? "", (text) => void run("docs.setMasterPrompt", { docId: doc.id, mpId, patch: { text } }));
  if (!mp) return <div className="lib-empty">That master prompt is gone.</div>;
  return (
    <div className="doc-main mp-edit">
      <div className="doc-head">
        <input className="meta-input edit-name pr-title" value={nameDraft.draft} onChange={(e) => nameDraft.onChange(e.target.value)} onBlur={nameDraft.flush} />
        <div className="mp-voice" title='Prepended to every line prompt as "He says:" / "She says:"'>
          {(["she", "he"] as const).map((v) => (
            <button
              key={v}
              className={`facet-chip ${mp.voice === v ? "on" : ""}`}
              onClick={() => void run("docs.setMasterPrompt", { docId: doc.id, mpId: mp.id, patch: { voice: v } })}
            >
              {v === "she" ? "She says" : "He says"}
            </button>
          ))}
        </div>
        {hasCommand("prompts.openPicker") && (
          <button
            className="panel-btn"
            title="Pick from the Prompts library"
            onClick={() => void dispatch("prompts.openPicker", { mp: { docId: doc.id, mpId: mp.id }, kind: "video" })}
          >
            <BookOpen size={13} /> Library
          </button>
        )}
        <button
          className="panel-btn"
          title="Copy the master prompt"
          onClick={() => {
            void navigator.clipboard.writeText(mp.text);
            toast("Master prompt copied");
          }}
        >
          <Copy size={13} /> Copy
        </button>
        <button className="icon-btn" title="Delete this master prompt" onClick={() => void run("docs.deleteMasterPrompt", { docId: doc.id, mpId: mp.id })}>
          <Trash2 size={14} />
        </button>
      </div>
      <textarea
        className="meta-input mp-text"
        placeholder="The master prompt for this project — character, style, camera, everything the generations share…"
        value={textDraft.draft}
        onChange={(e) => textDraft.onChange(e.target.value)}
        onBlur={textDraft.flush}
      />
      <div className="mp-preview">
        <em>Every line becomes:</em> {linePrompt(mp, "…the line itself…")}
      </div>
    </div>
  );
}

function Editor({ doc }: { doc: DocEntry }) {
  const toast = useApp((s) => s.toast);
  const navTarget = useDocs((s) => s.navTarget);
  const docName = useDraft(doc.name, (name) => name.trim() && void run("docs.rename", { docId: doc.id, name: name.trim() }));
  const focusedGroupId = useDocs((s) => s.focusedGroupId);
  const midTab = useDocs((s) => s.midTab);
  const lastDocId = useRef<string | null>(null);
  useEffect(() => {
    if (lastDocId.current !== doc.id) {
      lastDocId.current = doc.id;
      if (doc.kit && useDocs.getState().midTab !== "kit") useDocs.getState().setMidTab("kit");
      else if (!doc.kit && useDocs.getState().midTab === "kit") useDocs.getState().setMidTab("text");
    }
  }, [doc.id, doc.kit]);
  const activeMidTab = midTab === "kit" && !doc.kit ? "text" : midTab;
  const focusedGroup = doc.groups.find((g) => g.id === focusedGroupId) ?? doc.groups[0];
  useEffect(() => {
    // keep the focus valid when groups change under it
    if (doc.groups.length > 0 && !doc.groups.some((g) => g.id === focusedGroupId)) {
      useDocs.getState().focusGroup(doc.groups[0].id);
    }
  }, [doc.groups, focusedGroupId]);
  useEffect(() => {
    if (!navTarget) return;
    const id = useDocs.getState().consumeNavTarget();
    requestAnimationFrame(() => {
      const el = id ? groupEls.get(id) : null;
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.classList.add("flash");
      setTimeout(() => el.classList.remove("flash"), 1300);
    });
  }, [navTarget]);
  let hooks = 0;
  let paragraphs = 0;
  const labels = doc.groups.map((g) => {
    const tag = g.kind === "hook" ? `H${++hooks}` : `P${++paragraphs}`;
    return g.label && g.label !== tag ? `${tag} · ${g.label}` : tag;
  });
  const groupLabel = focusedGroup ? labels[doc.groups.indexOf(focusedGroup)] : "";

  return (
    <div className="doc-main">
      <div className="doc-head">
        <input className="meta-input edit-name pr-title" value={docName.draft} onChange={(e) => docName.onChange(e.target.value)} onBlur={docName.flush} />
        <WordSlider doc={doc} />
        <button
          className="panel-btn accent"
          title="Create/refresh this script's UGC and B-Rolls canvases in this project"
          disabled={doc.groups.length === 0}
          onClick={() => {
            void dispatch("docs.buildCanvases", { docId: doc.id }).then((r) => {
              useApp.getState().toast(r.ok ? `Canvases built — ${(r.value as { summary: string }).summary}` : r.error.message);
            });
          }}
        >
          <Workflow size={13} /> Build canvases
        </button>
        <button
          className="panel-btn"
          title="Download the whole document as JSON"
          onClick={() => {
            void run("docs.exportJson", { docId: doc.id });
            log("json", `exported "${doc.name}" as JSON`);
            toast("Document JSON downloaded");
          }}
        >
          <Braces size={13} /> Export JSON
        </button>
      </div>
      <div className="mid-tabs">
        {doc.kit && (
          <button className={activeMidTab === "kit" ? "on" : ""} onClick={() => useDocs.getState().setMidTab("kit")}>
            Kit brief
          </button>
        )}
        <button className={activeMidTab === "text" ? "on" : ""} onClick={() => useDocs.getState().setMidTab("text")}>
          Text editor
        </button>
        <button className={activeMidTab === "structure" ? "on" : ""} onClick={() => useDocs.getState().setMidTab("structure")}>
          Structure
        </button>
      </div>
      {activeMidTab === "kit" && doc.kit ? (
        <KitBriefView doc={doc} kit={doc.kit} />
      ) : activeMidTab === "structure" && doc.groups.length === 0 ? (
        <div className="lib-empty">
          <div className="big">Divide the script</div>
          <div>No HOOK/BODY headers were recognized. Add blocks below, fix the source (bottom-left icon) — or let a model try:</div>
          <button className="panel-btn accent" style={{ margin: "14px auto 0" }} onClick={() => void run("docs.aiStructure", { docId: doc.id })}>
            <Sparkles size={13} /> Structure with AI (OpenRouter)
          </button>
          <div className="doc-group-add" style={{ justifyContent: "center", marginTop: 12 }}>
            <button className="chip-btn" onClick={() => void run("docs.addGroup", { docId: doc.id, kind: "hook" })}>
              <Plus size={11} /> Hook
            </button>
            <button className="chip-btn" onClick={() => void run("docs.addGroup", { docId: doc.id, kind: "paragraph" })}>
              <Plus size={11} /> Paragraph
            </button>
          </div>
        </div>
      ) : activeMidTab === "text" ? (
        <TextEditor doc={doc} />
      ) : focusedGroup ? (
        <GroupCard doc={doc} group={focusedGroup} label={groupLabel} />
      ) : (
        <div className="lib-note">Pick a hook or paragraph in the sidebar — or write in the Text editor tab.</div>
      )}
    </div>
  );
}

export function DocsView() {
  const projectId = useProjects((s) => s.activeId);
  const docsMap = useDocs((s) => s.docs);
  const selectedId = useDocs((s) => s.selectedId);
  const docsLibOpen = useApp((st) => st.libOpen.docs);
  const LibraryEmbed = useLibraryAccess().EmbedView; // null while the Library plugin is off
  useEffect(() => {
    const projectDoc = Object.values(docsMap).find((d) => d.projectId === projectId);
    if ((projectDoc?.id ?? null) !== selectedId) useDocs.getState().select(projectDoc?.id ?? null);
  }, [projectId, docsMap, selectedId]);

  const init = useDocs((s) => s.init);
  const doc = useDocs((s) => (s.selectedId ? s.docs[s.selectedId] : undefined));
  useEffect(() => {
    void init();
  }, [init]);
  const docView = useDocs((s) => s.docView);
  return (
    <div className="library-view docs-view">
      <DocNav doc={doc} />
      {doc ? (
        <>
          {docView.kind === "masterPrompt" ? (
            <MasterPromptEditor doc={doc} mpId={docView.id} />
          ) : (
            <Editor doc={doc} />
          )}
          {docsLibOpen && (
          <aside className="doc-lib doc-lib-full">
            {LibraryEmbed ? (
              <LibraryEmbed
                embed={{
                  mode: "docs",
                  onPick: (item) => {
                    const active = useDocs.getState().activeBroll;
                    if (!active) return;
                    void run("docs.assignClip", { lineId: active.lineId, markId: active.markId, itemId: item.id });
                    useApp.getState().toast(`Assigned "${item.name}"`);
                  },
                }}
              />
            ) : (
              <div className="lib-note">The Library plugin is switched off (Settings → Plugins).</div>
            )}
          </aside>
          )}
          <ToolsRail host="docs" />
        </>
      ) : (
        <div className="lib-empty">
          <div className="big">One script per project</div>
          <div>Upload a .docx, or start from nothing and write it in the Text editor.</div>
          <div className="doc-empty-cta">
            <button className="panel-btn accent" onClick={() => void useDocs.getState().uploadDocument()}>
              <Upload size={14} /> Upload document
            </button>
            <button className="panel-btn" onClick={() => void run("docs.create", {})}>
              <Plus size={14} /> Start writing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
