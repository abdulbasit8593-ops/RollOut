/**
 * The Navigator panel (FP1-4, spec 4.2, ref-05): the project (a chevron menu
 * over `project.*`), the CANVASES of the project (filter, +, switch, rename /
 * duplicate / delete of the open one — all `workspace.*`), and the NODES of
 * the open canvas as a tree from the pure selector (`buildNavigator`): result
 * cards nested under their generator, a type icon + the manifest's minimap
 * colour, the display name (matches highlighted), a status dot, empty
 * generators muted.
 *
 * Selection mirrors the canvas BOTH ways through the store: rows draw
 * `node.selected`; a click is `nav.focusNode` (select + glide), Ctrl-click
 * `nav.select toggle`, Shift-click a range (`nav.select add`), Up/Down move
 * the selection, Enter centres, Delete deletes — every change a command
 * (I18), never a store write from here. A selection made on the canvas
 * scrolls the tree to it. `/` focuses the search while focus is not in an
 * editable (F12); the search is debounced 60 ms over precomputed haystacks
 * (F10). Beyond 200 visible rows the tree is windowed (in-house, plan
 * decision 6). The selector's cost is logged when it passes the 2 ms budget.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import { ChevronDown, ChevronRight, FileText, Image, Plus, Search, StickyNote, Video, Wand2, X } from "lucide-react";
import type { CtxMenuItem } from "../state/appStore";
import { useApp } from "../state/appStore";
import { useCanvas } from "../state/canvasStore";
import { useProjects } from "../projects/projectsStore";
import { run } from "../commands/ui";
import { isEditableTarget } from "../shortcuts/keymap";
import { minimapColorFor } from "../kernel/registry/nodeTypes";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { log } from "../plugins/terminal/store";
import { buildNavigator, searchNavigator, tokenize, visibleRows, type NavRow } from "./selector";
import { highlightSegments } from "./highlight";
import { ROW_H, WINDOW_THRESHOLD, scrollToRow, windowRows } from "./windower";

const SEARCH_DEBOUNCE_MS = 60; // F10: never search at keystroke rate
const BUDGET_MS = 2; // spec §4: the selector at 500 nodes
const SEP = "␞";
let lastBudgetLog = 0;

type NodeLike = { id: string; type?: string; data: Record<string, unknown> };

function iconFor(row: NavRow, node: NodeLike | undefined) {
  if (row.kind === "generator") return Wand2;
  if (row.kind === "note") return StickyNote;
  const media = node ? mediaTypeOf({ id: node.id, type: node.type ?? "", data: node.data }) : null;
  if (media === "video") return Video;
  if (media === "image") return Image;
  return FileText;
}

/* ------------------------------------------------------------------ header + canvases */

function Header() {
  const projectName = useProjects((s) => (s.activeId ? (s.projects[s.activeId]?.name ?? "Project") : "No project"));
  const canvasName = useApp((s) => s.canvases.find((c) => c.id === s.activeId)?.name ?? "");
  const openProjectMenu = (e: ReactMouseEvent) => {
    const ps = useProjects.getState();
    const items: CtxMenuItem[] = Object.values(ps.projects)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ label: `${p.id === ps.activeId ? "✓ " : ""}${p.name}`, run: () => void (p.id === ps.activeId ? 0 : run("project.enter", { projectId: p.id })) }));
    items.push({ label: "Back to projects…", run: () => void run("project.leave", {}) });
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };
  return (
    <div className="nav-head">
      <button className="nav-project" title="Switch project" onClick={openProjectMenu}>
        <span className="ell">{projectName}</span>
        <ChevronDown size={12} />
      </button>
      <div className="nav-subtitle ell" title={canvasName}>
        {canvasName || "—"}
      </div>
    </div>
  );
}

function Canvases() {
  const canvases = useApp((s) => s.canvases);
  const activeId = useApp((s) => s.activeId);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? canvases.filter((c) => c.name.toLowerCase().includes(q)) : canvases;
  }, [canvases, filter]);
  const commitRename = () => {
    const id = renaming;
    setRenaming(null);
    const name = draft.trim();
    if (!id || !name) return;
    void run("workspace.renameCanvas", { name }); // renames the OPEN canvas — the menu only offers it there
  };
  const menuFor = (e: ReactMouseEvent, id: string, name: string) => {
    e.preventDefault();
    const items: CtxMenuItem[] =
      id === activeId
        ? [
            {
              label: "Rename",
              run: () => {
                setDraft(name);
                setRenaming(id);
              },
            },
            { label: "Duplicate", run: () => void run("workspace.duplicateCanvas", {}) },
            {
              label: "Delete…",
              children: [
                { label: "Move its nodes to the neighbour, then delete", run: () => void run("workspace.deleteCanvas", { mode: "safe" }) },
                { label: "Delete with its Library items", danger: true, run: () => void run("workspace.deleteCanvas", { mode: "purge" }) },
              ],
            },
          ]
        : [{ label: "Open", run: () => void run("workspace.switchCanvas", { canvasId: id }) }];
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };
  return (
    <section className="nav-section">
      <div className="nav-section-head">
        <span className="nav-section-title">Canvases</span>
        <span className="grow" />
        <button className={`icon-btn${filterOpen ? " on" : ""}`} title="Filter canvases" onClick={() => setFilterOpen((o) => !o)}>
          <Search size={12} />
        </button>
        <button className="icon-btn" title="New canvas" onClick={() => void run("workspace.createCanvas", {})}>
          <Plus size={12} />
        </button>
      </div>
      {filterOpen && <input className="nav-search" placeholder="Filter canvases…" value={filter} onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => e.stopPropagation()} autoFocus />}
      <div className="nav-canvases">
        {shown.map((c) => (
          <div
            key={c.id}
            className={`nav-row${c.id === activeId ? " on" : ""}`}
            title={c.name}
            onClick={() => c.id !== activeId && void run("workspace.switchCanvas", { canvasId: c.id })}
            onDoubleClick={() => {
              if (c.id !== activeId) return;
              setDraft(c.name);
              setRenaming(c.id);
            }}
            onContextMenu={(e) => menuFor(e, c.id, c.name)}
          >
            {renaming === c.id ? (
              <input
                className="nav-rename"
                value={draft}
                autoFocus
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitRename();
                  else if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <span className="ell nav-preview">{c.name}</span>
            )}
          </div>
        ))}
        {shown.length === 0 && <div className="nav-note">{canvases.length === 0 ? "No canvas yet." : "No canvas matches."}</div>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ the node tree */

function Nodes() {
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  const selectedJoined = useCanvas((s) => s.nodes.filter((n) => n.selected).map((n) => n.id).join(SEP));
  const model = useMemo(() => buildNavigator(nodes as NodeLike[], edges), [nodes, edges]);
  const byNode = useMemo(() => new Map((nodes as NodeLike[]).map((n) => [n.id, n])), [nodes]);
  const selected = useMemo(() => new Set(selectedJoined ? selectedJoined.split(SEP) : []), [selectedJoined]);

  // the budget instrument: a debug line when the selector passed 2 ms (rate-limited, never a toast)
  useEffect(() => {
    if (model.ms > BUDGET_MS && Date.now() - lastBudgetLog > 5000) {
      lastBudgetLog = Date.now();
      log("navigator", `selector took ${model.ms.toFixed(1)} ms for ${model.nodeCount} nodes (budget ${BUDGET_MS} ms)`);
    }
  }, [model]);

  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setApplied(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);
  const tokens = useMemo(() => tokenize(applied), [applied]);
  const search = useMemo(() => (tokens.length ? searchNavigator(model, applied) : null), [model, applied, tokens.length]);

  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const expanded = useMemo(() => {
    const out = new Set<string>();
    for (const r of model.rows) if (r.children.length && !collapsed.has(r.id)) out.add(r.id);
    return out;
  }, [model, collapsed]);
  const list = useMemo(() => visibleRows(model, search, expanded), [model, search, expanded]);
  const indexOf = useMemo(() => new Map(list.map((r, i) => [r.id, i])), [list]);

  const [focusIdx, setFocusIdx] = useState(-1);
  const anchor = useRef<number>(-1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const treeRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  useEffect(() => {
    const el = treeRef.current;
    if (!el) return;
    setViewportH(el.clientHeight);
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // a selection made elsewhere (the canvas, an agent) scrolls the tree to its first row — uncollapsing its parent if need be
  useEffect(() => {
    const first = model.rows.find((r) => selected.has(r.id));
    if (!first) return;
    if (first.parentId && collapsed.has(first.parentId)) {
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(first.parentId!);
        return n;
      });
      return; // the next render has the row in the list
    }
    const idx = indexOf.get(first.id);
    if (idx === undefined) return;
    setFocusIdx(idx);
    const el = treeRef.current;
    if (el) {
      const next = scrollToRow(idx, el.scrollTop, el.clientHeight);
      if (next !== el.scrollTop) el.scrollTop = next;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJoined, indexOf]);

  // `/` focuses the search while focus is not in an editable (F12); Esc in the search clears it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e)) return;
      if (useApp.getState().view !== "canvas") return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const toggleCollapsed = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const onRowClick = (e: ReactMouseEvent, row: NavRow, idx: number) => {
    setFocusIdx(idx);
    if (e.shiftKey && anchor.current >= 0) {
      const [a, b] = anchor.current < idx ? [anchor.current, idx] : [idx, anchor.current];
      void run("nav.select", { nodeIds: list.slice(a, b + 1).map((r) => r.id), mode: "add" });
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      anchor.current = idx;
      void run("nav.select", { nodeIds: [row.id], mode: "toggle" });
      return;
    }
    anchor.current = idx;
    void run("nav.focusNode", { nodeId: row.id }); // select + glide (spec 4.2)
  };

  const commitRename = () => {
    const id = renaming;
    setRenaming(null);
    if (!id) return;
    void run("node.rename", { nodeId: id, name: draft.trim() });
  };

  const onRowMenu = (e: ReactMouseEvent, row: NavRow) => {
    e.preventDefault();
    const arm = selected.has(row.id) ? Promise.resolve() : run("nav.select", { nodeIds: [row.id] }).then(() => undefined);
    const items: CtxMenuItem[] = [
      { label: "Reveal on canvas", run: () => void run("nav.focusNode", { nodeId: row.id }) },
      {
        label: "Rename",
        run: () => {
          setDraft(row.derived ? "" : row.name);
          setRenaming(row.id);
        },
      },
      { label: "Copy", run: () => void arm.then(() => run("canvas.copySelection", { scope: "nodes" })) },
      { label: "Copy with workflow", run: () => void arm.then(() => run("canvas.copySelection", { scope: "upstream" })) },
      { label: "Copy with workflow + results", run: () => void arm.then(() => run("canvas.copySelection", { scope: "upstream+results" })) },
      { label: "Paste", run: () => void run("canvas.pasteGraph", { which: "selection" }) },
      { label: "Delete", danger: true, run: () => void arm.then(() => run("canvas.deleteSelection", {})) },
    ];
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  const onTreeKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    const move = (to: number) => {
      const idx = Math.max(0, Math.min(list.length - 1, to));
      const row = list[idx];
      if (!row) return;
      setFocusIdx(idx);
      anchor.current = idx;
      void run("nav.select", { nodeIds: [row.id] });
    };
    switch (e.key) {
      case "ArrowDown":
        move(focusIdx + 1);
        break;
      case "ArrowUp":
        move(focusIdx - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(list.length - 1);
        break;
      case "ArrowRight":
      case "ArrowLeft": {
        const row = list[focusIdx];
        if (row?.children.length) {
          if ((e.key === "ArrowRight") === collapsed.has(row.id)) toggleCollapsed(row.id);
        }
        break;
      }
      case "Enter": {
        const row = list[focusIdx];
        if (row) void run("nav.focusNode", { nodeId: row.id });
        break;
      }
      case "Delete":
      case "Backspace":
        if (selected.size) void run("canvas.deleteSelection", {});
        break;
      case "Escape":
        (e.currentTarget as HTMLElement).blur();
        break;
      default:
        return; // anything else keeps its normal meaning
    }
    e.preventDefault();
    e.stopPropagation(); // the canvas shortcuts must not fire underneath the tree
  };

  const windowed = list.length > WINDOW_THRESHOLD;
  const win = windowed ? windowRows(list.length, scrollTop, viewportH) : { start: 0, end: list.length, padTop: 0, padBottom: 0 };
  const slice = list.slice(win.start, win.end);

  return (
    <section className="nav-section nav-nodes">
      <div className="nav-section-head">
        <span className="nav-section-title">Nodes</span>
        <em className="nav-count">{search ? `${search.matches.size} of ${model.nodeCount}` : model.nodeCount}</em>
        <span className="grow" />
      </div>
      <div className="nav-search-wrap">
        <Search size={12} className="nav-search-icon" />
        <input
          ref={searchRef}
          className="nav-search"
          placeholder="Search nodes… ( / )"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              setQuery("");
              setApplied("");
              e.currentTarget.blur();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              treeRef.current?.focus();
              if (focusIdx < 0 && list[0]) setFocusIdx(0);
            }
          }}
          aria-label="Search nodes"
        />
        {query && (
          <button className="icon-btn nav-search-clear" title="Clear (Esc)" onClick={() => setQuery("")}>
            <X size={11} />
          </button>
        )}
      </div>
      <div ref={treeRef} className="nav-tree" tabIndex={0} role="tree" aria-label="Nodes" onKeyDown={onTreeKey} onScroll={(e) => windowed && setScrollTop(e.currentTarget.scrollTop)}>
        {list.length === 0 && <div className="nav-note">{model.nodeCount === 0 ? "Nothing on this canvas yet." : "No node matches — try fewer words."}</div>}
        {win.padTop > 0 && <div style={{ height: win.padTop }} />}
        {slice.map((row, i) => {
          const idx = win.start + i;
          const node = byNode.get(row.id);
          const Icon = iconFor(row, node);
          const isSel = selected.has(row.id);
          const parentCollapsed = row.children.length > 0 && collapsed.has(row.id);
          return (
            <div
              key={row.id}
              role="treeitem"
              aria-selected={isSel}
              aria-level={row.depth + 1}
              aria-expanded={row.children.length ? !parentCollapsed : undefined}
              className={`nav-tree-row${isSel ? " on" : ""}${idx === focusIdx ? " focus" : ""}${row.empty ? " empty" : ""}`}
              style={{ paddingLeft: 6 + row.depth * 16, height: ROW_H }}
              title={row.name}
              onClick={(e) => onRowClick(e, row, idx)}
              onDoubleClick={() => {
                setDraft(row.derived ? "" : row.name);
                setRenaming(row.id);
              }}
              onContextMenu={(e) => onRowMenu(e, row)}
            >
              {row.children.length > 0 ? (
                <button
                  className="nav-chev"
                  title={parentCollapsed ? "Expand" : "Collapse"}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCollapsed(row.id);
                  }}
                >
                  {parentCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </button>
              ) : (
                <span className="nav-chev-gap" />
              )}
              <span className="nav-type-dot" style={{ background: minimapColorFor(row.type, node?.data ?? {}) }} />
              <Icon size={12} className="nav-type-icon" />
              {renaming === row.id ? (
                <input
                  className="nav-rename"
                  value={draft}
                  autoFocus
                  placeholder={row.derived ? row.name : ""}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={commitRename}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") commitRename();
                    else if (e.key === "Escape") setRenaming(null);
                  }}
                />
              ) : (
                <span className={`ell nav-name${row.derived ? " derived" : ""}`}>
                  {highlightSegments(row.name, tokens).map((s, k) => (s.hit ? <mark key={k}>{s.text}</mark> : <span key={k}>{s.text}</span>))}
                </span>
              )}
              {row.status && <span className={`nav-status ${row.status}`} title={row.status} />}
            </div>
          );
        })}
        {win.padBottom > 0 && <div style={{ height: win.padBottom }} />}
      </div>
    </section>
  );
}

export function NavigatorPanel() {
  return (
    <div className="nav-panel">
      <Header />
      <Canvases />
      <Nodes />
    </div>
  );
}
