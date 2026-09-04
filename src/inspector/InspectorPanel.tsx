/**
 * The Inspector (FP1-2, spec 2.2) — the core `canvas-right` panel that
 * replaced the canvas preview panel. It follows the canvas SELECTION: one
 * node → its display name (editable inline → node.rename), the Edit |
 * Details segmented control (inspector.setTab), MediaView for media nodes,
 * then the sections the `inspectorSections` registry says apply (sorted by
 * order). Nothing in here branches on a node type — sections do, through
 * `appliesTo`.
 *
 * THE SCROLL RULE (write it into every scrollable panel): the panel is a flex
 * column with `min-height: 0` on every link of the chain and the body is
 * `flex: 1 1 auto; min-height: 0; overflow-y: auto` — without `min-height: 0`
 * a flex child refuses to shrink below its content and the panel grows off
 * screen instead of scrolling.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { X } from "lucide-react";
import { run } from "../commands/ui";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { useLibrary } from "../library/libraryStore";
import { displayName } from "../canvas/displayName";
import { MediaView } from "../media/MediaView";
import { listInspectorSections, mediaTypeOf, sectionsFor, subscribeInspectorSections, type InspectorTab } from "../kernel/registry/inspectorSections";
import { usePlayhead } from "./liveEdit";

const asComponent = (c: unknown): ComponentType<{ nodeId: string }> | null => (typeof c === "function" ? (c as ComponentType<{ nodeId: string }>) : null);
const WIDTH_KEY = "inspector";
const DEFAULT_W = 380;

/** The header name: shows the display name, edits in place, commits on Enter/blur (only when it really changed). */
function InlineName({ nodeId, text, derived }: { nodeId: string; text: string; derived: boolean }) {
  const [draft, setDraft] = useState(text);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    setDraft(text);
    setEditing(false);
  }, [nodeId, text]);
  const commit = () => {
    setEditing(false);
    // an EMPTY draft is a real request (clear the override on a generator/note — the command decides and toasts for a card)
    if (draft.trim() !== text) void run("node.rename", { nodeId, name: draft }).then((r) => !r.ok && setDraft(text));
    else setDraft(text);
  };
  return (
    <input
      className={`insp-name${derived && !editing ? " derived" : ""}`}
      value={draft}
      title="Click to rename (Enter commits, Esc cancels)"
      onFocus={() => setEditing(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          setDraft(text);
          setEditing(false);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function InspectorPanel() {
  const open = useApp((s) => s.inspectorOpen);
  const tab = useApp((s) => s.inspectorTab);
  const fullscreen = useApp((s) => s.fullscreen !== null);
  // YIELD POLICY (user smoke, 2026-09-05): the preview keeps playing under a card's hover preview — unmounting it
  // restarted the clip every time the mouse crossed a card. It yields only to surfaces that REPLACE it: the fullscreen
  // viewer, and the Library editor open inside the canvas-hosted Library panel. Both hooks run unconditionally —
  // a hook behind a short-circuit changed the hook count when the panel opened and blanked the whole UI.
  const libOpen = useApp((s) => s.libOpen.canvas);
  const libEditing = useLibrary((s) => s.editingId !== null);
  const libEditor = libOpen && libEditing;
  const manualW = useApp((s) => s.inspectorW[WIDTH_KEY] ?? null);
  const selCount = useCanvas((s) => s.nodes.reduce((n, x) => n + (x.selected ? 1 : 0), 0));
  const node = useCanvas((s) => (selCount === 1 ? s.nodes.find((x) => x.selected) : undefined));
  useSyncExternalStore(subscribeInspectorSections, listInspectorSections, listInspectorSections); // re-render when a plugin adds a section
  const drag = useRef<{ x: number; w: number } | null>(null);
  if (!open) return null;
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.6), Math.max(300, manualW)) : DEFAULT_W;

  const body = (() => {
    if (!node) {
      return <div className="insp-empty">{selCount === 0 ? "Select a node to inspect it." : `${selCount} nodes selected — pick one.`}</div>;
    }
    const like = { id: node.id, type: node.type, data: node.data as Record<string, unknown> };
    const sections = sectionsFor(like, tab);
    const isMedia = mediaTypeOf(like) !== null;
    return (
      <>
        {isMedia && (
          <MediaView
            node={node}
            surface="canvas.inspector"
            yieldSlot={fullscreen || libEditor}
            stampDuration
            followSeek
            onTime={usePlayhead.getState().setT}
            onDoubleClick={() => void run("media.fullscreen", { nodeId: node.id })}
            className="insp-media"
          />
        )}
        {sections.length === 0 && <div className="insp-empty">Nothing to {tab} for this node.</div>}
        {sections.map((s) => {
          const Comp = asComponent(s.component);
          return (
            <section key={s.id} className="insp-section" data-section={s.id}>
              <div className="insp-section-title">{s.title}</div>
              {Comp ? <Comp nodeId={node.id} /> : null}
            </section>
          );
        })}
      </>
    );
  })();

  const name = node ? displayName({ id: node.id, type: node.type, data: node.data as Record<string, unknown> }, (id) => canvasStore.getState().nodes.find((n) => n.id === id)) : null;
  const setTab = (t: InspectorTab) => void run("inspector.setTab", { tab: t });
  return (
    <aside className="inspector" style={{ width: panelW }}>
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
          if (d) useApp.getState().setInspectorW(WIDTH_KEY, d.w + (d.x - e.clientX));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="insp-head">
        {node && name ? <InlineName nodeId={node.id} text={name.text} derived={name.derived} /> : <span className="insp-name derived">Inspector</span>}
        <div className="insp-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "edit"} className={`panel-tab-btn${tab === "edit" ? " on" : ""}`} onClick={() => setTab("edit")}>
            Edit
          </button>
          <button role="tab" aria-selected={tab === "details"} className={`panel-tab-btn${tab === "details" ? " on" : ""}`} onClick={() => setTab("details")}>
            Details
          </button>
        </div>
        <button className="icon-btn" title="Hide the Inspector (the rail button brings it back)" onClick={() => useApp.getState().setInspectorOpen(false)}>
          <X size={14} />
        </button>
      </div>
      <div className="insp-body">{body}</div>
    </aside>
  );
}
