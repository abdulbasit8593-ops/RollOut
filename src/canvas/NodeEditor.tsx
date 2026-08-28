/**
 * The node editor — the inspector's replacement on the canvas. Double-click
 * a ready video or image node and the matching editor opens as a full-height
 * right rail: a playable stage at true aspect for videos, a contained image
 * stage with Fullscreen for images, plus the canvas workflow actions the
 * inspector used to own — Pick / Like (they feed the navigator's dots),
 * Make Global for images, attached notes (the node's own and its
 * generator's), the source prompt, and Show on canvas. Esc or clicking the
 * pane closes it. Width is store-backed and remembered.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Crosshair, Globe, Heart, Maximize2, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { useProjects } from "../projects/projectsStore";
import { useDisplayable } from "../preview/displayable";
import { collectNoteTexts } from "../gen/batchOps";
import { togglePick } from "../gen/genFeature";
import { getRf } from "./rfInstance";

const SEP = "\u241E";

export function NodeEditor() {
  const nodeId = useApp((s) => s.nodeEditor);
  const node = useCanvas((s) => (nodeId ? s.nodes.find((n) => n.id === nodeId) : undefined));
  const item = useDisplayable(node);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);

  const projectId = useProjects((s) => s.activeId) ?? "none";
  const manualW = useApp((s) => s.inspectorW[`node-editor:${projectId}`] ?? null);
  const drag = useRef<{ x: number; w: number } | null>(null);

  const notesJoined = useCanvas((s) => {
    if (!node) return "";
    const own = collectNoteTexts(s.nodes, s.edges, node.id);
    const genId = (node.data as { genId?: string }).genId;
    const inherited = genId ? collectNoteTexts(s.nodes, s.edges, genId) : [];
    return [...own, ...inherited.filter((t) => !own.includes(t))].join(SEP);
  });
  const genPrompt = useCanvas((s) => {
    if (!node) return "";
    const genId = (node.data as { genId?: string }).genId;
    const gen = genId ? s.nodes.find((n) => n.id === genId) : undefined;
    return ((gen?.data as { prompt?: string } | undefined)?.prompt ?? (node.data as { prompt?: string }).prompt ?? "") as string;
  });
  const flags = useCanvas((s) => {
    const n = node ? s.nodes.find((x) => x.id === node.id) : undefined;
    if (!n || (n.type !== "genImage" && n.type !== "genVideo")) return "";
    const d = n.data as { picked?: boolean; liked?: boolean };
    return `${d.picked ? 1 : 0}${d.liked ? 1 : 0}`;
  });

  // Esc closes (before the canvas's other Esc handlers)
  useEffect(() => {
    if (!nodeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        useApp.getState().setNodeEditor(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [nodeId]);

  if (!nodeId || !node || !item?.src) return null;

  const d = node.data as {
    name?: string;
    width?: number;
    height?: number;
    kind?: string;
    blobKey?: string;
    posterKey?: string;
  };
  const isImage = node.type === "genImage" || (node.type === "asset" && d.kind === "image");
  const aspect = d.width && d.height ? `${d.width} / ${d.height}` : isImage ? "3 / 4" : "9 / 16";
  const targetH = Math.min(Math.round(window.innerHeight * 0.52), 640);
  const ar = d.width && d.height ? d.width / d.height : isImage ? 3 / 4 : 9 / 16;
  const autoW = Math.min(820, Math.max(400, Math.round(targetH * ar) + 26));
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.85), Math.max(340, manualW)) : autoW;
  const notes = notesJoined ? notesJoined.split(SEP) : [];
  const close = () => useApp.getState().setNodeEditor(null);

  const publish = () => {
    const proj = useProjects.getState();
    const project = proj.activeId ? proj.projects[proj.activeId] : undefined;
    if (!project) return;
    void import("../gallery/galleryStore").then(({ useGallery }) =>
      useGallery.getState().publish({
        name: d.name ?? "image",
        projectId: project.id,
        projectName: project.name,
        blobKey: d.blobKey,
        posterKey: d.posterKey,
        width: d.width,
        height: d.height,
      }),
    );
    useApp.getState().toast("Published — available globally");
  };

  return (
    <aside className="side-panel right lib-details node-editor" style={{ width: panelW }}>
      <div
        className="panel-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: panelW };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const dd = drag.current;
          if (dd) useApp.getState().setInspectorW(`node-editor:${projectId}`, dd.w + (dd.x - e.clientX));
        }}
        onPointerUp={(e) => {
          drag.current = null;
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="panel-head">
        <span className="panel-title ell">{d.name ?? (isImage ? "Image" : "Video")}</span>
        <span className="grow" />
        <button className="icon-btn" title="Close (Esc)" onClick={close}>
          <X size={15} />
        </button>
      </div>

      <div className="meta-tab">
        <div className="edit-stage" style={{ aspectRatio: aspect }}>
          {isImage ? (
            <img src={item.src} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          ) : (
            <>
              <video
                key={node.id}
                ref={videoRef}
                src={item.src}
                muted={muted}
                playsInline
                loop
                autoPlay
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onClick={() => {
                  const v = videoRef.current;
                  if (v) void (v.paused ? v.play() : v.pause());
                }}
              />
              <button
                className="mute-btn nodrag"
                title={muted ? "Unmute" : "Mute"}
                onClick={(e) => {
                  e.stopPropagation();
                  setMuted((m) => !m);
                }}
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </>
          )}
        </div>

        <div className="panel-actions-row">
          {!isImage && (
            <button
              className="panel-btn"
              onClick={() => {
                const v = videoRef.current;
                if (v) void (v.paused ? v.play() : v.pause());
              }}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />} {playing ? "Pause" : "Play"}
            </button>
          )}
          <button
            className="panel-btn"
            onClick={() => useApp.getState().setFullscreen({ kind: isImage ? "image" : "video", src: item.src!, name: d.name })}
          >
            <Maximize2 size={13} /> Fullscreen
          </button>
          <button
            className="panel-btn"
            title="Center the canvas on this node"
            onClick={() => {
              void getRf()?.fitView({ nodes: [{ id: node.id }], duration: 420, maxZoom: 1, padding: 0.4 });
            }}
          >
            <Crosshair size={13} /> Show on canvas
          </button>
        </div>

        {flags && (
          <div className="panel-actions-row">
            <button
              className={`panel-btn take-pick ${flags[0] === "1" ? "on" : ""}`}
              title={flags[0] === "1" ? "Unpick this take" : "Pick this take — marks the line done"}
              onClick={() => togglePick(node.id)}
            >
              <Check size={13} /> {flags[0] === "1" ? "Picked" : "Pick"}
            </button>
            <button
              className={`panel-btn take-like ${flags[1] === "1" ? "on" : ""}`}
              title="Like — liked takes never pile up on Rearrange"
              onClick={() => canvasStore.getState().updateNodeData(node.id, { liked: flags[1] !== "1" })}
            >
              <Heart size={12} fill={flags[1] === "1" ? "currentColor" : "none"} /> {flags[1] === "1" ? "Liked" : "Like"}
            </button>
            {isImage && (
              <button className="panel-btn" title="Make this image available globally" onClick={publish}>
                <Globe size={13} /> Global
              </button>
            )}
          </div>
        )}
        {!flags && isImage && (
          <div className="panel-actions-row">
            <button className="panel-btn" title="Make this image available globally" onClick={publish}>
              <Globe size={13} /> Global
            </button>
          </div>
        )}

        {genPrompt && (
          <div className="meta-facts">
            <div className="fact-prompt">
              <em>Prompt</em>
              <span>{genPrompt}</span>
            </div>
          </div>
        )}

        {notes.length > 0 && (
          <>
            <label className="meta-label">Attached notes</label>
            <div className="ne-notes">
              {notes.map((t, i) => (
                <div key={i} className="ne-note">
                  {t}
                </div>
              ))}
            </div>
          </>
        )}

        <div className="meta-facts">
          <div>
            <em>Size</em>
            {d.width ? `${d.width}×${d.height}` : "—"}
          </div>
        </div>
      </div>
    </aside>
  );
}
