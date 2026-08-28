/**
 * The canvas tools rail — a slim vertical strip of icon tools on the right
 * edge. Its first tool is the Library: click to open the full embedded
 * library (search, filters, editors, everything), click again to collapse.
 * The panel is resizable and remembers its width. Double-clicking a library
 * item drops it onto the canvas at true dimensions; right-click offers the
 * frame/ingredient assignments for the selected video generators.
 */
import { useRef } from "react";
import { LibraryBig, SquareTerminal } from "lucide-react";
import { useApp } from "../state/appStore";
import { useTerminal } from "../terminal/terminalStore";
import { canvasStore, cascadeFrom } from "../state/canvasStore";
import { useLibrary } from "../library/libraryStore";
import type { LibraryItem } from "../library/types";
import { absolutePath } from "../library/libraryCore";
import { LibraryView } from "../library/LibraryView";
import { assignFrameFromSpec, type FrameSpec } from "../panels/LeftPanel";
import { newId } from "../utils/ids";
import { getRf } from "./rfInstance";

function specOf(item: LibraryItem): FrameSpec {
  return {
    name: item.name,
    path: (() => {
      const roots = useLibrary.getState().roots;
      for (const loc of item.locations) {
        const root = roots.find((r) => r.id === loc.rootId);
        if (root) return absolutePath(root, loc.relPath);
      }
      return "";
    })(),
    blobKey: item.mediaBlobKey,
    posterKey: item.posterKey,
    width: item.width,
    height: item.height,
  };
}

function addItemToCanvas(item: LibraryItem) {
  const spec = specOf(item);
  const isImage = (item.mediaKind ?? "video") === "image";
  const h = 300;
  const ar = item.width && item.height ? item.width / item.height : 9 / 16;
  const w = Math.min(560, Math.max(110, Math.round(h * ar)));
  const rf = getRf();
  const center = rf ? rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) : { x: 200, y: 200 };
  const store = canvasStore.getState();
  const pos = cascadeFrom(center, store.nodes);
  store.snapshot();
  store.mutate(
    (d) => ({
      nodes: [
        ...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
        {
          id: newId("asset"),
          type: "asset",
          position: pos,
          width: w,
          height: h,
          selected: true,
          data: {
            kind: isImage ? "image" : "video",
            status: "ready",
            libraryItemId: item.id,
            name: item.name,
            path: spec.path,
            blobKey: item.mediaBlobKey,
            posterKey: item.posterKey,
            width: item.width,
            height: item.height,
            durationSec: item.durationSec,
          },
        } as never,
      ],
      edges: d.edges,
    }),
    { snapshot: false },
  );
}

/** The slim tools strip — a REAL flex column at its host view's right edge,
 *  part of the layout skeleton (nothing floats, nothing overlaps). */
export function ToolsRail({ host }: { host: "canvas" | "docs" }) {
  const open = useApp((s) => s.libOpen[host]);
  const termOpen = useTerminal((s) => s.open);
  const unseen = useTerminal((s) => s.unseenErrors);
  return (
    <div className="tools-rail">
      <button
        className={`rail-btn ${open ? "on" : ""}`}
        title={host === "canvas" ? "Library — double-click adds to canvas, right-click assigns frames" : "Library — click a clip to assign it to the armed b-roll"}
        onClick={() => useApp.getState().setLibOpen(host, !open)}
      >
        <LibraryBig size={16} />
      </button>
      <button
        className={`rail-btn rail-term ${termOpen ? "on" : ""}`}
        title="Terminal — live narration of every generation, poll and error"
        onClick={() => useTerminal.getState().toggle()}
      >
        <SquareTerminal size={16} />
        {!termOpen && unseen > 0 && <span className="rail-badge">{unseen}</span>}
      </button>
    </div>
  );
}

/** The canvas's embedded library — an in-flow flex sibling: opening it
 *  shrinks the canvas beside it, exactly like the lines navigator does on
 *  the left. */
export function CanvasLibPanel() {
  const open = useApp((s) => s.libOpen.canvas);
  const projectKey = "canvaslib";
  const manualW = useApp((s) => s.inspectorW[projectKey] ?? null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.7), Math.max(340, manualW)) : 520;
  if (!open) return null;
  return (
        <aside className="canvas-lib" style={{ width: panelW }}>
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
              if (d) useApp.getState().setInspectorW(projectKey, d.w + (d.x - e.clientX));
            }}
            onPointerUp={(e) => {
              drag.current = null;
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            }}
          />
          <LibraryView
            embed={{
              mode: "canvas",
              onDouble: addItemToCanvas,
              menuExtras: (item) => [
                { label: "Add to canvas", run: () => addItemToCanvas(item) },
                ...((item.mediaKind ?? "video") === "image"
                  ? [
                      { label: "Set as START frame (selected gens)", run: () => assignFrameFromSpec(specOf(item), "first") },
                      { label: "Set as END frame (selected gens)", run: () => assignFrameFromSpec(specOf(item), "last") },
                      { label: "Add as ingredient (selected gens)", run: () => assignFrameFromSpec(specOf(item), "ingredient") },
                    ]
                  : []),
              ],
            }}
          />
        </aside>
  );
}
