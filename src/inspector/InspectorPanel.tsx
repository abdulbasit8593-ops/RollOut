/**
 * The Inspector (FP1-2, spec 2.2; rebuilt FP3-1; reordered 2026-09-16) — the
 * core `canvas-right` panel that follows the canvas SELECTION. THREE asides
 * in a row, all one contribution — and since 2026-09-16 the PREVIEW is the
 * rightmost, fixed one; every other panel opens to its LEFT (the user: the
 * editor must always know where the picture is):
 *
 *   [ Adjust panel ]  [ subpanel: Details (Edit only when a plugin adds one) ]  [ the Inspector: name + toolbar + the preview ]
 *        left                            left of the preview                                the media at its real bytes, RIGHT
 *
 * The preview is MediaView (the full image / the real clip — never a poster
 * unless it is yielding to the fullscreen viewer); a double-click on it opens
 * fullscreen. The toolbar opens the Adjust panel (`inspector.toggleAdjust`)
 * and the subpanel on a tab (`inspector.setTab`); the subpanel's sections
 * come from the `inspectorSections` registry (sorted by order) — the Adjust
 * panel shows the registry's "adjust" tab (the grade, and since 2026-09-16
 * the speed; trimming lives on the canvas timeline). Nothing in here branches
 * on a node type — sections do, through `appliesTo`. Single click on a card
 * opens the Inspector alone, double click opens it with the subpanel
 * (`inspector.reveal`, dispatched by the canvas).
 *
 * THE SCROLL RULE (write it into every scrollable panel): the panel is a flex
 * column with `min-height: 0` on every link of the chain and the body is
 * `flex: 1 1 auto; min-height: 0; overflow-y: auto` — without `min-height: 0`
 * a flex child refuses to shrink below its content and the panel grows off
 * screen instead of scrolling.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { X } from "lucide-react";
import { SlidersIcon } from "@phosphor-icons/react/dist/csr/Sliders";
import { InfoIcon } from "@phosphor-icons/react/dist/csr/Info";
import { ScissorsIcon } from "@phosphor-icons/react/dist/csr/Scissors";
import { CameraIcon } from "@phosphor-icons/react/dist/csr/Camera";
import { ArrowsOutIcon } from "@phosphor-icons/react/dist/csr/ArrowsOut";
import { run } from "../commands/ui";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { displayName } from "../canvas/displayName";
import { MediaView } from "../media/MediaView";
import { listInspectorSections, mediaTypeOf, previewFor, sectionsFor, subscribeInspectorSections, type InspectorTab } from "../kernel/registry/inspectorSections";
import { usePlayhead } from "./liveEdit";
import { keyOf } from "../shortcuts/keymap";

const asComponent = (c: unknown): ComponentType<{ nodeId: string }> | null => (typeof c === "function" ? (c as ComponentType<{ nodeId: string }>) : null);
/** FP3-1: a new width key — the old "inspector" entry held 380s that would have kept the panel small */
const WIDTH_KEY = "inspector-v2";
const DEFAULT_W = 560;
const SUB_W = 340;
const ADJUST_W = 320;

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

type Like = { id: string; type: string | undefined; data: Record<string, unknown> };

/** The registry's sections of one tab for one node, rendered in order. */
function Sections({ like, tab, verb }: { like: Like; tab: InspectorTab; verb: string }) {
  const sections = sectionsFor(like, tab);
  if (sections.length === 0) return <div className="insp-empty">Nothing to {verb} for this node.</div>;
  return (
    <>
      {sections.map((s) => {
        const Comp = asComponent(s.component);
        return (
          <section key={s.id} className="insp-section" data-section={s.id}>
            <div className="insp-section-title">{s.title}</div>
            {Comp ? <Comp nodeId={like.id} /> : null}
          </section>
        );
      })}
    </>
  );
}

export function InspectorPanel() {
  const open = useApp((s) => s.inspectorOpen);
  const storedTab = useApp((s) => s.inspectorTab);
  const subOpen = useApp((s) => s.inspectorSub);
  const adjustOpen = useApp((s) => s.adjustOpen);
  const fullscreen = useApp((s) => s.fullscreen !== null);
  const onCanvas = useApp((s) => s.view === "canvas"); // the canvas stays mounted-hidden under every tab (I9): its Inspector must not keep decoding + driving the playhead behind the Library pane (review round)
  // YIELD POLICY (user smoke, 2026-09-05): the preview keeps playing under a card's hover preview — unmounting it
  // restarted the clip every time the mouse crossed a card. It yields only to a surface that REPLACES it: the
  // fullscreen viewer.
  const manualW = useApp((s) => s.inspectorW[WIDTH_KEY] ?? null);
  const selCount = useCanvas((s) => s.nodes.reduce((n, x) => n + (x.selected ? 1 : 0), 0));
  const node = useCanvas((s) => (selCount === 1 ? s.nodes.find((x) => x.selected) : undefined));
  useSyncExternalStore(subscribeInspectorSections, listInspectorSections, listInspectorSections); // re-render when a plugin adds a section
  const drag = useRef<{ x: number; w: number } | null>(null);
  if (!open) return null;
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.6), Math.max(300, manualW)) : DEFAULT_W;

  const like: Like | null = node ? { id: node.id, type: node.type, data: node.data as Record<string, unknown> } : null;
  const media = like ? mediaTypeOf(like) : null;
  const pluginPreview = like ? previewFor(like) : null; // 2026-09-17: a plugin's player (the sequence card's) takes the preview aside
  const name = like ? displayName(like, (id) => canvasStore.getState().nodes.find((n) => n.id === id)) : null;
  const empty = <div className="insp-empty">{selCount === 0 ? "Select a node to inspect it." : `${selCount} nodes selected — pick one.`}</div>;
  const setTab = (t: InspectorTab) => void run("inspector.setTab", { tab: t });
  const shotKey = keyOf("editor.screenshot");
  // 2026-09-16: the core Edit tab retired (trim lives on the canvas timeline, speed in Adjust) — the tab only shows when a plugin adds an edit section
  const hasEdit = like ? sectionsFor(like, "edit").length > 0 : false;
  const tab: InspectorTab = storedTab === "edit" && !hasEdit ? "details" : storedTab;

  return (
    <div className="insp-group">
      {adjustOpen && like && media && (
        <aside className="inspector insp-side insp-adjust" style={{ width: ADJUST_W }}>
          <div className="insp-head">
            <span className="insp-side-title">Adjust</span>
            <span className="grow" />
            <button className="icon-btn" title="Close the Adjust panel" onClick={() => void run("inspector.toggleAdjust", { open: false })}>
              <X size={14} />
            </button>
          </div>
          <div className="insp-body">
            <Sections like={like} tab="adjust" verb="adjust" />
          </div>
        </aside>
      )}
      {subOpen && like && (
        <aside className="inspector insp-side insp-sub" style={{ width: SUB_W }}>
          <div className="insp-head">
            {hasEdit ? (
              <div className="insp-tabs" role="tablist">
                <button role="tab" aria-selected={tab === "edit"} className={`panel-tab-btn${tab === "edit" ? " on" : ""}`} onClick={() => setTab("edit")}>
                  Edit
                </button>
                <button role="tab" aria-selected={tab === "details"} className={`panel-tab-btn${tab === "details" ? " on" : ""}`} onClick={() => setTab("details")}>
                  Details
                </button>
              </div>
            ) : (
              <span className="insp-side-title">Details</span>
            )}
            <span className="grow" />
            <button className="icon-btn" title="Close the subpanel" onClick={() => void run("inspector.toggleSub", { open: false })}>
              <X size={14} />
            </button>
          </div>
          <div className="insp-body">
            <Sections like={like} tab={tab} verb={tab} />
          </div>
        </aside>
      )}
      <aside className="inspector insp-preview" style={{ width: panelW }}>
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
          {like && name ? <InlineName nodeId={like.id} text={name.text} derived={name.derived} /> : <span className="insp-name derived">Inspector</span>}
          <button className="icon-btn" title="Hide the Inspector (the rail button brings it back)" onClick={() => void run("inspector.toggle", { open: false })}>
            <X size={14} />
          </button>
        </div>
        {like && (
          <div className="insp-toolbar" role="toolbar">
            {media && (
              <button className={`panel-btn mini${adjustOpen ? " on" : ""}`} title="Colour adjustments and speed — opens the Adjust panel to the left" onClick={() => void run("inspector.toggleAdjust", {})}>
                <SlidersIcon size={13} /> Adjust
              </button>
            )}
            <button className={`panel-btn mini${subOpen && tab === "details" ? " on" : ""}`} title="Name, tags, provenance, Library metadata — in the panel to the left" onClick={() => (subOpen && tab === "details" ? void run("inspector.toggleSub", { open: false }) : setTab("details"))}>
              <InfoIcon size={13} /> Details
            </button>
            {hasEdit && (
              <button className={`panel-btn mini${subOpen && tab === "edit" ? " on" : ""}`} title="Edits a plugin added — in the panel to the left" onClick={() => (subOpen && tab === "edit" ? void run("inspector.toggleSub", { open: false }) : setTab("edit"))}>
                <ScissorsIcon size={13} /> Edit
              </button>
            )}
            <span className="grow" />
            {media === "video" && (
              <button className="icon-btn" title={`Screenshot the frame the preview shows, as a new card beside the clip (${shotKey})`} onClick={() => void run("media.screenshot", { nodeId: like.id })}>
                <CameraIcon size={14} />
              </button>
            )}
            {media && (
              <button className="icon-btn" title="Fullscreen (double-click the preview, or Shift+F)" onClick={() => void run("media.fullscreen", { nodeId: like.id })}>
                <ArrowsOutIcon size={14} />
              </button>
            )}
          </div>
        )}
        <div className="insp-body">
          {!like || !node ? (
            empty
          ) : pluginPreview ? (
            (() => {
              const Comp = pluginPreview.component as React.ComponentType<{ nodeId: string }>;
              return <Comp nodeId={node.id} />;
            })()
          ) : media ? (
            <MediaView
              node={node}
              surface="canvas.inspector"
              yieldSlot={fullscreen || !onCanvas}
              stampDuration
              followSeek
              onTime={usePlayhead.getState().setT}
              onDoubleClick={() => void run("media.fullscreen", { nodeId: node.id })}
              className="insp-media"
            />
          ) : (
            <div className="insp-empty">No preview for this node — open Details.</div>
          )}
        </div>
      </aside>
    </div>
  );
}
