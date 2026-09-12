/**
 * The dock renderer (2026-09-13): draws the layout tree — splits as flex
 * rows / columns with a DIVIDER between neighbours (drag it to resize; the
 * live fraction stays local, ONE `studio.setSplit` commits on release —
 * I19), panes with a slim head (the title is the DRAG GRIP: drop it on
 * another pane and the two trade places through `studio.swapPanes`). The
 * pane bodies come from the caller — this file knows nothing about the pool,
 * the preview or the timeline.
 */
import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsSixVertical";
import { run } from "../../../commands/ui";
import { normalizeSizes, PANE_TITLES, type LayoutNode, type PaneId } from "./model";

const MIN = 0.1;

export interface DockPanes {
  body: (pane: PaneId) => ReactNode;
  /** extra controls right of a pane's title */
  tools?: (pane: PaneId) => ReactNode;
}

function Divider({ dir, path, index, sizes, onLive, onCommit }: { dir: "row" | "column"; path: number[]; index: number; sizes: number[]; onLive: (s: number[] | null) => void; onCommit: (s: number[]) => void }) {
  const drag = useRef<{ start: number; length: number; sizes: number[] } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const parent = e.currentTarget.parentElement;
    if (!parent) return;
    const r = parent.getBoundingClientRect();
    drag.current = { start: dir === "row" ? e.clientX : e.clientY, length: dir === "row" ? r.width : r.height, sizes };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const live = (e: PointerEvent<HTMLDivElement>): number[] | null => {
    const d = drag.current;
    if (!d || d.length <= 0) return null;
    const delta = ((dir === "row" ? e.clientX : e.clientY) - d.start) / d.length;
    const a = d.sizes[index] + delta;
    const b = d.sizes[index + 1] - delta;
    const dd = a < MIN ? delta + (MIN - a) : b < MIN ? delta - (MIN - b) : delta;
    const next = [...d.sizes];
    next[index] = d.sizes[index] + dd;
    next[index + 1] = d.sizes[index + 1] - dd;
    return normalizeSizes(next);
  };
  return (
    <div
      className={`dock-divider ${dir}`}
      title="Drag to resize"
      data-path={path.join(",")}
      onPointerDown={onDown}
      onPointerMove={(e) => {
        if (drag.current) onLive(live(e));
      }}
      onPointerUp={(e) => {
        const s = live(e);
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onLive(null);
        if (s) onCommit(s);
      }}
    />
  );
}

function Split({ node, path, panes, dragging, setDragging }: { node: LayoutNode & { kind: "split" }; path: number[]; panes: DockPanes; dragging: PaneId | null; setDragging: (p: PaneId | null) => void }) {
  const [live, setLive] = useState<number[] | null>(null);
  const sizes = live ?? node.sizes;
  return (
    <div className={`dock-split ${node.dir}`}>
      {node.children.map((c, i) => (
        <div key={i} className="dock-cell" style={{ flex: `${sizes[i]} 1 0%` }}>
          <Node node={c} path={[...path, i]} panes={panes} dragging={dragging} setDragging={setDragging} />
          {i < node.children.length - 1 && <Divider dir={node.dir} path={path} index={i} sizes={node.sizes} onLive={setLive} onCommit={(s) => void run("studio.setSplit", { path, sizes: s })} />}
        </div>
      ))}
    </div>
  );
}

function Pane({ pane, panes, dragging, setDragging }: { pane: PaneId; panes: DockPanes; dragging: PaneId | null; setDragging: (p: PaneId | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`dock-pane${over && dragging && dragging !== pane ? " drop" : ""}${dragging === pane ? " lifting" : ""}`}
      data-pane={pane}
      onDragOver={(e) => {
        if (dragging && dragging !== pane) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const from = (e.dataTransfer.getData("text/x-studio-pane") || dragging) as PaneId | "";
        if (from && from !== pane) void run("studio.swapPanes", { a: from, b: pane });
        setDragging(null);
      }}
    >
      <div
        className="dock-pane-head"
        draggable
        title="Drag onto another panel to swap places"
        onDragStart={(e) => {
          e.dataTransfer.setData("text/x-studio-pane", pane);
          e.dataTransfer.effectAllowed = "move";
          setDragging(pane);
        }}
        onDragEnd={() => setDragging(null)}
      >
        <DotsSixVerticalIcon size={12} className="dock-grip" />
        <span className="dock-pane-title">{PANE_TITLES[pane]}</span>
        <span className="grow" />
        {panes.tools?.(pane)}
      </div>
      <div className="dock-pane-body">{panes.body(pane)}</div>
    </section>
  );
}

function Node(p: { node: LayoutNode; path: number[]; panes: DockPanes; dragging: PaneId | null; setDragging: (p: PaneId | null) => void }) {
  return p.node.kind === "pane" ? <Pane pane={p.node.pane} panes={p.panes} dragging={p.dragging} setDragging={p.setDragging} /> : <Split node={p.node} path={p.path} panes={p.panes} dragging={p.dragging} setDragging={p.setDragging} />;
}

export function DockLayout({ root, panes }: { root: LayoutNode; panes: DockPanes }) {
  const [dragging, setDragging] = useState<PaneId | null>(null);
  return (
    <div className="dock-root">
      <Node node={root} path={[]} panes={panes} dragging={dragging} setDragging={setDragging} />
    </div>
  );
}
