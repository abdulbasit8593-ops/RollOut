/**
 * The dock renderer (2026-09-13): draws the layout tree — splits as flex
 * rows / columns with a DIVIDER between neighbours (drag it to resize: the
 * live fractions are written straight to the cells' style, no React render
 * per pointer move; ONE `studio.setSplit` commits on release — I19), and
 * panes with a thin GRIP strip at the top (no title: drag the strip onto
 * another pane and the two trade places through `studio.swapPanes`). The
 * pane bodies come from the caller — this file knows nothing about the pool,
 * the preview or the timeline.
 */
import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { DotsSixIcon } from "@phosphor-icons/react/dist/csr/DotsSix";
import { run } from "../../../commands/ui";
import { normalizeSizes, PANE_TITLES, type LayoutNode, type PaneId } from "./model";

const MIN = 0.1;
const PANE_MIME = "application/x-broll-studio-pane";

export interface DockPanes {
  body: (pane: PaneId) => ReactNode;
}

const flexOf = (s: number) => `${s} 1 0%`;

function Divider({ dir, index, sizes, cells, onCommit }: { dir: "row" | "column"; index: number; sizes: number[]; cells: React.MutableRefObject<(HTMLDivElement | null)[]>; onCommit: (s: number[]) => void }) {
  const drag = useRef<{ start: number; length: number; sizes: number[]; last: number[] | null } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const parent = e.currentTarget.parentElement?.parentElement; // cell → split
    if (!parent) return;
    const r = parent.getBoundingClientRect();
    drag.current = { start: dir === "row" ? e.clientX : e.clientY, length: dir === "row" ? r.width : r.height, sizes, last: null };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.classList.add(dir === "row" ? "dock-resizing-x" : "dock-resizing-y");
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
  const apply = (s: number[]) => {
    // straight to the DOM: the panes (the preview, the timeline) must not re-render sixty times a second
    s.forEach((v, i) => {
      const el = cells.current[i];
      if (el) el.style.flex = flexOf(v);
    });
  };
  const end = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const s = d.last;
    drag.current = null;
    document.body.classList.remove("dock-resizing-x", "dock-resizing-y");
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (s) onCommit(s);
  };
  return (
    <div
      className={`dock-divider ${dir}`}
      title="Drag to resize"
      onPointerDown={onDown}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const s = live(e);
        if (s) {
          d.last = s;
          apply(s);
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
    />
  );
}

function Split({ node, path, panes, dragging, setDragging }: { node: LayoutNode & { kind: "split" }; path: number[]; panes: DockPanes; dragging: PaneId | null; setDragging: (p: PaneId | null) => void }) {
  const cells = useRef<(HTMLDivElement | null)[]>([]);
  return (
    <div className={`dock-split ${node.dir}`}>
      {node.children.map((c, i) => (
        <div
          key={i}
          className="dock-cell"
          style={{ flex: flexOf(node.sizes[i]) }}
          ref={(el) => {
            cells.current[i] = el;
          }}
        >
          <Node node={c} path={[...path, i]} panes={panes} dragging={dragging} setDragging={setDragging} />
          {i < node.children.length - 1 && <Divider dir={node.dir} index={i} sizes={node.sizes} cells={cells} onCommit={(s) => void run("studio.setSplit", { path, sizes: s })} />}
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
        // only a PANE drag lands here — a Media card's drag is the timeline's business
        if (dragging && dragging !== pane && Array.from(e.dataTransfer.types).includes(PANE_MIME)) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(PANE_MIME) as PaneId | "";
        if (!from) return;
        e.preventDefault();
        setOver(false);
        if (from !== pane) void run("studio.swapPanes", { a: from, b: pane });
        setDragging(null);
      }}
    >
      <div
        className="dock-pane-grip"
        draggable
        title={`${PANE_TITLES[pane]} — drag onto another panel to swap places`}
        onDragStart={(e) => {
          e.dataTransfer.setData(PANE_MIME, pane);
          e.dataTransfer.effectAllowed = "move";
          setDragging(pane);
        }}
        onDragEnd={() => setDragging(null)}
      >
        <DotsSixIcon size={12} />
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
