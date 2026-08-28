/**
 * The Text editor tab: the document's raw text as neutral blocks — ¶1, ¶2 —
 * where a "block" is exactly what the parser will later read as one unit.
 * No roles, no hooks-vs-paragraphs — that's the Structure tab's job.
 *
 * Bug-free editing is the whole point, so the rows are UNCONTROLLED: React
 * seeds each row's text once and never renders it again; typing mutates the
 * DOM and a ref, so nothing can yank the caret. Only structural edits
 * (Enter splits a block, Backspace at a block's start merges it up) rebuild
 * rows, and then the caret is placed deliberately. Text soft-wraps; there is
 * never a horizontal scrollbar.
 *
 * Leaving the tab (or switching documents) applies changes: the document is
 * restructured from the edited text, with a toast reporting the result.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../state/appStore";
import type { CtxMenuItem } from "../state/appStore";
import { useDocs } from "./docsStore";
import { structureBlocks, type BlockAssign } from "./docsCore";
import type { DocEntry } from "./types";

export function TextEditor({ doc }: { doc: DocEntry }) {
  const blocksRef = useRef<{ text: string; ov: BlockAssign }[]>([]);
  const [version, setVersion] = useState(0);
  const rowEls = useRef(new Map<number, HTMLElement>());
  const docId = doc.id;

  // seed per document AND per external content change (an upload that
  // replaces this doc's content bumps updatedAt and re-seeds); saved
  // routing comes back so the editor never forgets its hooks/paragraphs
  const seedKey = `${docId}:${doc.updatedAt}`;
  const seeded = useRef<string | null>(null);
  if (seeded.current !== seedKey) {
    seeded.current = seedKey;
    blocksRef.current =
      doc.source.length > 0
        ? doc.source.map((text, i) => ({ text, ov: doc.blockAssigns?.[i] ?? null }))
        : [{ text: "", ov: null }];
  }

  const apply = useMemo(
    () => () => {
      const entries = blocksRef.current.filter((b) => b.text.trim());
      const current = useDocs.getState().docs[docId];
      if (!current) return;
      const routed = entries.some((b) => b.ov);
      if (!routed && entries.map((b) => b.text.trim()).join("\n") === current.source.join("\n")) return;
      useDocs.getState().applyBlocks(
        docId,
        entries.map((b) => b.text.trim()),
        entries.map((b) => b.ov),
      );
      const after = useDocs.getState().docs[docId];
      const hooks = after?.groups.filter((g) => g.kind === "hook").length ?? 0;
      const paras = (after?.groups.length ?? 0) - hooks;
      useApp.getState().toast(`Restructured — ${hooks} hook${hooks === 1 ? "" : "s"} · ${paras} paragraph${paras === 1 ? "" : "s"}`);
    },
    [docId],
  );

  // leaving the tab or switching documents applies the edits
  useEffect(() => apply, [apply]);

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
          range.setStart(node, Math.max(0, Math.min(len, offset - at)));
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          return;
        }
        at += len;
      }
      // empty row: caret at start
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(true);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    });
  };

  const caretIn = (el: HTMLElement): number => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return el.textContent?.length ?? 0;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer)) return el.textContent?.length ?? 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let at = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node === range.startContainer) return at + range.startOffset;
      at += node.textContent?.length ?? 0;
    }
    return at;
  };

  const onKeyDown = (i: number) => (e: React.KeyboardEvent) => {
    const el = rowEls.current.get(i);
    if (!el) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const at = caretIn(el);
      const text = el.textContent ?? "";
      const ov = blocksRef.current[i]?.ov ?? null;
      blocksRef.current.splice(i, 1, { text: text.slice(0, at).trimEnd(), ov }, { text: text.slice(at).trimStart(), ov: null });
      setVersion((v) => v + 1);
      focusRow(i + 1, 0);
      return;
    }
    if (e.key === "Backspace" && caretIn(el) === 0 && window.getSelection()?.isCollapsed && i > 0) {
      e.preventDefault();
      const text = el.textContent ?? "";
      const prev = blocksRef.current[i - 1];
      const junction = prev.text.length;
      blocksRef.current[i - 1] = { text: text ? `${prev.text} ${text}`.replace(/\s+/g, " ").trimEnd() : prev.text, ov: prev.ov };
      blocksRef.current.splice(i, 1);
      setVersion((v) => v + 1);
      focusRow(i - 1, text ? junction + 1 : junction);
    }
  };

  const blockCount = blocksRef.current.length;
  void version;

  const routeMenu = (i: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    const texts = blocksRef.current.map((b) => ({ text: b.text, strong: false }));
    const built = structureBlocks(texts, blocksRef.current.map((b) => b.ov));
    const hookCount = built.groups.filter((g) => g.kind === "hook").length;
    const setOv = (ov: BlockAssign) => {
      blocksRef.current[i] = { ...blocksRef.current[i], ov };
      setVersion((v) => v + 1);
    };
    const items: CtxMenuItem[] = [];
    for (let n = 1; n <= hookCount; n++) items.push({ label: `→ Hook ${n}`, run: () => setOv({ kind: "hook", n }) });
    items.push({ label: "→ New hook", run: () => setOv({ kind: "hook-new" }) });
    items.push({ label: "→ New paragraph", run: () => setOv({ kind: "paragraph-new" }) });
    if (blocksRef.current[i]?.ov) items.push({ label: "Auto (continue previous)", run: () => setOv(null) });
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  return (
    <div className="te-wrap">
      <div className="te-note">
        {blockCount} block{blockCount === 1 ? "" : "s"} — each ¶ is read as one unit when you switch to Structure. Enter
        starts a new block · Backspace at a block's start merges it up.
      </div>
      <div className="te-rows">
        {blocksRef.current.map((b, i) => (
          <TeRow
            key={`${docId}:${version}:${i}`}
            index={i}
            initial={b.text}
            ov={b.ov}
            rowEls={rowEls}
            onKeyDown={onKeyDown(i)}
            onContextMenu={routeMenu(i)}
            onCommit={(t) => (blocksRef.current[i] = { ...blocksRef.current[i], text: t })}
          />
        ))}
      </div>
    </div>
  );
}

function ovLabel(ov: BlockAssign): { text: string; cls: string } | null {
  if (!ov) return null;
  if (ov.kind === "hook") return { text: `→H${ov.n}`, cls: "h" };
  if (ov.kind === "hook-new") return { text: "→H+", cls: "h" };
  return { text: "→P", cls: "p" };
}

function TeRow({
  index,
  initial,
  ov,
  rowEls,
  onKeyDown,
  onContextMenu,
  onCommit,
}: {
  index: number;
  initial: string;
  ov: BlockAssign;
  rowEls: React.MutableRefObject<Map<number, HTMLElement>>;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onCommit: (text: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = initial; // seeded exactly once — React never re-renders this text
    rowEls.current.set(index, el);
    return () => {
      rowEls.current.delete(index);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const chip = ovLabel(ov);
  return (
    <div className="te-row" onContextMenu={onContextMenu}>
      <span className={`te-gutter ${chip?.cls ?? ""}`} title={chip ? "Routed — right-click to change" : "Right-click to route this block"}>
        {chip ? chip.text : `¶${index + 1}`}
      </span>
      <div
        ref={ref}
        className="te-text"
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck={false}
        onInput={(e) => onCommit((e.target as HTMLElement).textContent ?? "")}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

