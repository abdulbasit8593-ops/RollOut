/**
 * The Inspector (FP1-2, spec 2.2; rebuilt FP3-1; reordered 2026-09-16; ONE
 * column since 2026-09-17) — the core `canvas-right` panel that follows the
 * canvas SELECTION. The preview aside is a scrolling column: the name, the
 * toolbar, the media at its real bytes, and UNDER it the sections — for
 * sound the Audio settings first (In / Out / Speed / Volume), then Details
 * (name, tags, provenance, the Library form; a plugin's Edit sections after
 * them) behind a collapsible head (`inspector.toggleSub`). The grade keeps
 * its own aside to the LEFT for pictures (it is big):
 *
 *   [ Adjust panel (image / video) ]  [ the Inspector: name + toolbar + the preview + the sections under it ]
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
 * The header wears the node's STATUS as an inline pill (the node status
 * standard: the one presentation, mode "always" — idle and done show too)
 * for every type whose manifest shows a status; the pill subscribes to that
 * one node's run, never to the canvas store.
 *
 * THE SCROLL RULE (write it into every scrollable panel): the panel is a flex
 * column with `min-height: 0` on every link of the chain and the body is
 * `flex: 1 1 auto; min-height: 0; overflow-y: auto` — without `min-height: 0`
 * a flex child refuses to shrink below its content and the panel grows off
 * screen instead of scrolling.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { X } from "lucide-react";
import { SlidersIcon } from "@phosphor-icons/react/dist/csr/Sliders";
import { InfoIcon } from "@phosphor-icons/react/dist/csr/Info";
import { ScissorsIcon } from "@phosphor-icons/react/dist/csr/Scissors";
import { CameraIcon } from "@phosphor-icons/react/dist/csr/Camera";
import { ArrowsOutIcon } from "@phosphor-icons/react/dist/csr/ArrowsOut";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { commandTitle, hasCommand, run } from "../commands/ui";
import { MicrophoneIcon } from "@phosphor-icons/react/dist/csr/Microphone";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/csr/FloppyDisk";
import { useApp } from "../state/appStore";
import { canvasIndex, KEY_SEP } from "../state/canvasIndex";
import { useCanvasKey, useNodeContent } from "../state/useCanvasIndex";
import { displayName } from "../canvas/displayName";
import { MediaView } from "../media/MediaView";
import { listInspectorSections, mediaTypeOf, previewFor, sectionsFor, subscribeInspectorSections, type InspectorTab } from "../kernel/registry/inspectorSections";
import { inspectorAutoPlay, useInspectorPlayback } from "../media/inspectorPlayback";
import { keyOf } from "../shortcuts/keymap";
import { StatusPill } from "../canvas/status/StatusPill";
import { statusUiFor } from "../canvas/status/statusUi";
import { readLegacyStatus } from "../canvas/status/useNodeStatus";
import { handleOf } from "../kernel/media/pool";

const asComponent = (c: unknown): ComponentType<{ nodeId: string }> | null => (typeof c === "function" ? (c as ComponentType<{ nodeId: string }>) : null);
/** FP3-1: a new width key — the old "inspector" entry held 380s that would have kept the panel small */
const WIDTH_KEY = "inspector-v2";
const DEFAULT_W = 560;
const ADJUST_W = 320;

/** The header's status: the one pill, inline, in "always" mode — only for a type whose manifest shows a status. */
function InspectorStatus({ nodeId, type, data }: { nodeId: string; type: string | undefined; data: Record<string, unknown> }) {
  const sui = statusUiFor(type);
  const legacy = useMemo(() => readLegacyStatus(data), [data]); // the legacy read adapter (until the S8 migration)
  if (sui.pill === "none") return null;
  return (
    <StatusPill
      nodeId={nodeId}
      lastRun={data.lastRun}
      {...(legacy ? { legacy } : {})}
      hasMedia={handleOf(data as { blobKey?: string; path?: string; ephemeral?: boolean }) !== null}
      mode="always"
      {...(sui.orphan ? { orphan: sui.orphan } : {})}
      variant="inline"
    />
  );
}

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
  const playback = useInspectorPlayback(); // kernel.inspectorPlayback: "play" = select plays a video (today), "still" = the poster until a click
  // YIELD POLICY (user smoke, 2026-09-05): the preview keeps playing under a card's hover preview — unmounting it
  // restarted the clip every time the mouse crossed a card. It yields only to a surface that REPLACES it: the
  // fullscreen viewer.
  const manualW = useApp((s) => s.inspectorW[WIDTH_KEY] ?? null);
  // the graph index (rebuild step C2b): the selection count and key, then the ONE card's content — a new object only
  // when its type or data changed, so a drag frame or a click on another card never re-renders the column
  const selCount = useCanvasKey("selectedCount");
  const selectedKey = useCanvasKey("selectedKey");
  const nodeId = selCount === 1 ? selectedKey.split(KEY_SEP)[0] || null : null;
  const node = useNodeContent(nodeId);
  useSyncExternalStore(subscribeInspectorSections, listInspectorSections, listInspectorSections); // re-render when a plugin adds a section
  const drag = useRef<{ x: number; w: number } | null>(null);
  if (!open) return null;
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.6), Math.max(300, manualW)) : DEFAULT_W;

  const like: Like | null = node ? { id: node.id, type: node.type, data: node.data as Record<string, unknown> } : null;
  const media = like ? mediaTypeOf(like) : null;
  const pluginPreview = like ? previewFor(like) : null; // 2026-09-17: a plugin's player (the sequence card's) takes the preview aside
  const name = like ? displayName(like, (id) => canvasIndex.current().nodeById.get(id)) : null;
  const empty = <div className="insp-empty">{selCount === 0 ? "Select a node to inspect it." : `${selCount} nodes selected — pick one.`}</div>;
  const setTab = (t: InspectorTab) => void run("inspector.setTab", { tab: t });
  const shotKey = keyOf("editor.screenshot");
  // 2026-09-16: the core Edit tab retired (trim lives on the canvas timeline, speed in Adjust) — the tab only shows when a plugin adds an edit section
  const hasEdit = like ? sectionsFor(like, "edit").length > 0 : false;
  const tab: InspectorTab = storedTab === "edit" && !hasEdit ? "details" : storedTab;

  // 2026-09-17: the Adjust panel stays a LEFT aside for pictures (the grade is big); for sound and anything else its sections sit under the preview
  const adjustInline = like ? media !== "image" && media !== "video" : false;
  const detailsCount = like ? sectionsFor(like, "details").length + (hasEdit ? sectionsFor(like, "edit").length : 0) : 0;

  return (
    <div className="insp-group">
      {adjustOpen && like && media && !adjustInline && (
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
          {like && <InspectorStatus key={like.id} nodeId={like.id} type={like.type} data={like.data} />}
          <button className="icon-btn" title="Hide the Inspector (the rail button brings it back)" onClick={() => void run("inspector.toggle", { open: false })}>
            <X size={14} />
          </button>
        </div>
        {like && (
          <div className="insp-toolbar" role="toolbar">
            {media && !adjustInline && (
              <button className={`panel-btn mini${adjustOpen ? " on" : ""}`} title="Colour adjustments and speed — opens the Adjust panel to the left" onClick={() => void run("inspector.toggleAdjust", {})}>
                <SlidersIcon size={13} /> Adjust
              </button>
            )}
            <button className={`panel-btn mini${subOpen ? " on" : ""}`} title={subOpen ? "Hide the details under the preview" : "Show the details under the preview"} onClick={() => void run("inspector.toggleSub", {})}>
              <InfoIcon size={13} /> Details
            </button>
            {hasEdit && (
              <button className={`panel-btn mini${subOpen && tab === "edit" ? " on" : ""}`} title="Edits a plugin added — under the preview" onClick={() => setTab("edit")}>
                <ScissorsIcon size={13} /> Edit
              </button>
            )}
            <span className="grow" />
            {media === "video" && (
              <button className="icon-btn" title={`Screenshot the frame the preview shows, as a new card beside the clip (${shotKey})`} onClick={() => void run("media.screenshot", { nodeId: like.id })}>
                <CameraIcon size={14} />
              </button>
            )}
            {media === "video" && hasCommand("py.transcribeVideos") && (
              <button className="icon-btn" title={commandTitle("py.transcribeVideos")} onClick={() => void run("py.transcribeVideos", { nodeIds: [like.id] })}>
                <MicrophoneIcon size={14} />
              </button>
            )}
            {Array.isArray(like.data.words) && hasCommand("py.transcriptSrt") && (
              <>
                <button
                  className="icon-btn"
                  title="Copy the subtitles (SRT) to the clipboard"
                  onClick={() =>
                    void run("py.transcriptSrt", { nodeId: like.id }).then((r) => {
                      if (r.ok) void navigator.clipboard.writeText((r.value as { srt: string }).srt);
                    })
                  }
                >
                  <ClosedCaptioningIcon size={14} />
                </button>
                <button className="icon-btn" title="Save the subtitles as a .srt file" onClick={() => void run("py.exportSrt", { nodeId: like.id })}>
                  <FloppyDiskIcon size={14} />
                </button>
              </>
            )}
            {media && (
              <button className="icon-btn" title="Fullscreen (double-click the preview, or Shift+F)" onClick={() => void run("media.fullscreen", { nodeId: like.id })}>
                <ArrowsOutIcon size={14} />
              </button>
            )}
          </div>
        )}
        <div className="insp-body insp-column">
          {!like || !node ? (
            empty
          ) : (
            <>
              <div className="insp-stage">
                {pluginPreview ? (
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
                    clock="inspector"
                    autoPlay={inspectorAutoPlay(playback)}
                    onDoubleClick={() => void run("media.fullscreen", { nodeId: node.id })}
                    className="insp-media"
                  />
                ) : (
                  <div className="insp-empty">No preview for this node — its details are below.</div>
                )}
              </div>
              {adjustInline && sectionsFor(like, "adjust").length > 0 && (
                <div className="insp-stack">
                  <Sections like={like} tab="adjust" verb="adjust" />
                </div>
              )}
              <div className={`insp-details${subOpen ? " open" : ""}`}>
                <button className="insp-details-head" onClick={() => void run("inspector.toggleSub", {})} title={subOpen ? "Collapse" : "Expand"}>
                  {subOpen ? <CaretDownIcon size={11} weight="bold" /> : <CaretRightIcon size={11} weight="bold" />}
                  <span>Details</span>
                  <span className="grow" />
                  <em>{detailsCount}</em>
                </button>
                {subOpen && (
                  <div className="insp-stack">
                    <Sections like={like} tab="details" verb="inspect" />
                    {hasEdit && <Sections like={like} tab="edit" verb="edit" />}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
