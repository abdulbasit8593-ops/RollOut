/**
 * The canvas inspector — the Library editor's design, transplanted. One
 * unified panel (no tabs): media on top at FULL BLEED (the panel's width
 * scales to the clip/image aspect, so nothing letterboxes), then name,
 * actions (Download · Show on canvas), category/tags, and the facts.
 *
 * Videos: muted by default with a hover unmute button; Space toggles play
 * (double-Space restarts), clicking the video toggles too. Esc collapses.
 */
import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Globe, Check, Heart,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Download,
  Plus,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { Node } from "@xyflow/react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { copyFile, writeFile } from "@tauri-apps/plugin-fs";
import { useProjects } from "../projects/projectsStore";
import { useApp } from "../state/appStore";
import { collectNoteTexts } from "../gen/batchOps";
import { togglePick } from "../gen/genFeature";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { getRf } from "../canvas/rfInstance";
import { getStorage } from "../storage/storage";
import { isTauri } from "../platform/platform";
import { formatDuration } from "../utils/format";
import { isDisplayable, useDisplayable } from "../preview/displayable";
import { modelById, videoModelById } from "../gen/models";
import type { AssetNodeData, GenImageData, GenVideoData } from "../types";

const reducedMotion = () =>
  typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function describe(node: Node): { origin: string; model?: string; prompt?: string; extra?: string } {
  if (node.type === "genImage") {
    const d = node.data as GenImageData;
    return { origin: "Generated image", model: modelById(d.model).name, prompt: d.prompt, extra: d.aspect };
  }
  if (node.type === "genVideo") {
    const d = node.data as GenVideoData;
    return { origin: "Generated video", model: videoModelById(d.videoModel).name, prompt: d.prompt, extra: `${d.durationSec}s` };
  }
  const d = node.data as AssetNodeData;
  return { origin: d.kind === "video" ? "Uploaded video" : "Uploaded image" };
}

function commitData(nodeId: string, patch: Record<string, unknown>): void {
  canvasStore.getState().mutate((draft) => ({
    nodes: draft.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
    edges: draft.edges,
  }));
}

function browserDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** Save this node's media to disk (save dialog on desktop, download in web). */
async function downloadNode(node: Node, src: string | null): Promise<void> {
  const toast = useApp.getState().toast;
  try {
    const d = node.data as { name?: string; blobKey?: string; path?: string; kind?: string };
    const isGen = node.type === "genImage" || node.type === "genVideo" || Boolean(d.blobKey);
    const ext = node.type === "genImage" ? "jpg" : node.type === "genVideo" ? "webm" : (d.path?.split(".").pop() ?? "mp4");
    const base = String(d.name ?? "media").replace(/[<>:"/\\|?*]/g, " ").trim() || "media";
    const filename = `${base}.${ext}`;

    if (isTauri) {
      const dest = await saveDialog({ defaultPath: filename, title: "Save as…" });
      if (typeof dest !== "string") return;
      if (isGen && d.blobKey) {
        const blob = await getStorage().getPoster(d.blobKey);
        if (!blob) throw new Error("bytes missing");
        await writeFile(dest, new Uint8Array(await blob.arrayBuffer()));
      } else if (d.path) {
        await copyFile(d.path, dest);
      } else {
        throw new Error("nothing to save");
      }
    } else {
      if (isGen && d.blobKey) {
        const blob = await getStorage().getPoster(d.blobKey);
        if (!blob) throw new Error("bytes missing");
        browserDownload(filename, blob);
      } else if (src) {
        browserDownload(filename, await (await fetch(src)).blob());
      }
    }
    toast("Saved");
  } catch (err) {
    console.warn("panel.download", String(err));
    toast("Couldn't save that file");
  }
}

function ChipRow({
  label,
  values,
  placeholder,
  onChange,
}: {
  label: string;
  values: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setDraft("");
  };
  return (
    <>
      <label className="meta-label">{label}</label>
      <div className="tag-row">
        <input
          className="meta-input grow"
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button className="icon-btn" title={`Add ${label.toLowerCase()}`} onClick={add}>
          <Plus size={14} />
        </button>
      </div>
      {values.length > 0 && (
        <div className="tag-chips">
          {values.map((v) => (
            <span key={v} className="tag-chip">
              {v}
              <button title="Remove" onClick={() => onChange(values.filter((x) => x !== v))}>
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

export function RightPanel() {
  const open = useApp((s) => s.rightOpen);
  const inspectorNodeId = useApp((s) => s.inspectorNodeId);
  const node = useCanvas((s) => (inspectorNodeId ? s.nodes.find((n) => n.id === inspectorNodeId) : undefined));
  // user-resizable width: null = auto (aspect-driven), number = manual —
  // remembered per project across the whole session
  const projectId = useProjects((s) => s.activeId) ?? "none";
  // the app store owns the width (hydrated from localStorage once) — a
  // plain subscription, so no render-timing can ever snap it back
  const manualW = useApp((s) => s.inspectorW[projectId] ?? null);
  const setManualW = (w: number | null) => useApp.getState().setInspectorW(projectId, w);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const notesJoined = useCanvas((s) => {
    if (!node) return "";
    const own = collectNoteTexts(s.nodes, s.edges, node.id);
    const genId = (node.data as { genId?: string }).genId;
    const inherited = genId ? collectNoteTexts(s.nodes, s.edges, genId) : [];
    return [...own, ...inherited.filter((t) => !own.includes(t))].join("\u241E");
  });
  const noteTexts = notesJoined ? notesJoined.split("\u241E") : [];
  const takeFlags = useCanvas((s) => {
    const n = node ? s.nodes.find((x) => x.id === node.id) : undefined;
    if (!n || (n.type !== "genImage" && n.type !== "genVideo")) return "";
    const d = n.data as { picked?: boolean; liked?: boolean };
    return `${d.picked ? 1 : 0}${d.liked ? 1 : 0}`;
  });
  const item = useDisplayable(node);

  const panelRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [name, setName] = useState("");
  const [muted, setMuted] = useState(true);
  const lastSpace = useRef(0);

  useEffect(() => {
    setName(String((node?.data as { name?: string } | undefined)?.name ?? ""));
    setMuted(true);
    if (open && panelRef.current && !reducedMotion()) {
      gsap.fromTo(panelRef.current, { x: 32, opacity: 0 }, { x: 0, opacity: 1, duration: 0.24, ease: "power2.out", clearProps: "x,opacity" });
    }
  }, [inspectorNodeId, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Space owns the preview video while the panel shows one (capture phase so
  // the canvas hand-pan shortcut never sees it). Double-Space restarts.
  useEffect(() => {
    if (!open || !node || item?.kind !== "video") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " ") return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const v = videoRef.current;
      if (!v) return;
      const now = performance.now();
      const doubleTap = now - lastSpace.current < 350;
      lastSpace.current = now;
      if (doubleTap) {
        v.currentTime = 0;
        void v.play();
      } else {
        void (v.paused ? v.play() : v.pause());
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, node?.id, item?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !node) {
    return (
      <button className="panel-edge-tab right" title="Open the inspector" onClick={() => useApp.getState().toggleRight(true)}>
        <ChevronLeft size={14} />
      </button>
    );
  }

  const empty = !node || !item || !item.src || !isDisplayable(node);
  const aspect = item?.width && item.height ? item.width / item.height : item?.kind === "video" ? 9 / 16 : 3 / 4;
  const targetH = Math.min(Math.round(window.innerHeight * 0.62), 780);
  const autoW = empty ? 340 : Math.min(840, Math.max(530, Math.round(targetH * aspect) + 26));
  const panelW = manualW != null ? Math.min(Math.round(window.innerWidth * 0.85), Math.max(340, manualW)) : autoW;
  const info = node ? describe(node) : null;
  const asset = node?.type === "asset" ? (node.data as AssetNodeData) : null;
  const data = (node?.data ?? {}) as { tags?: string[]; category?: string };

  return (
    <aside className="side-panel right lib-details" ref={panelRef} style={{ width: panelW }}>
      <div
        className={`panel-resize ${resizing ? "dragging" : ""}`}
        title="Drag to resize"
        onPointerDown={(e) => {
          e.preventDefault();
          dragRef.current = { startX: e.clientX, startW: panelW };
          setResizing(true);
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (d) setManualW(d.startW + (d.startX - e.clientX)); // right-docked: dragging left grows
        }}
        onPointerUp={(e) => {
          dragRef.current = null;
          setResizing(false);
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        }}
      />
      <div className="panel-head">
        {empty ? (
          <span className="panel-title">Inspector</span>
        ) : (
          <div className="grow">
            <input
              className="meta-input edit-name"
              value={name}
              placeholder="Name"
              onChange={(e) => setName(e.target.value)}
              onBlur={() => node && name.trim() && name !== (node.data as { name?: string }).name && commitData(node.id, { name: name.trim() })}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
          </div>
        )}
        <button className="icon-btn" title="Collapse (Esc)" onClick={() => useApp.getState().toggleRight(false)}>
          <ChevronRight size={15} />
        </button>
      </div>

      {empty ? (
        <div className="panel-empty">Click an image or video on the canvas to inspect it here.</div>
      ) : (
        <div className="meta-tab">
          <div className="edit-stage" style={{ aspectRatio: `${item.width ?? (item.kind === "video" ? 9 : 3)} / ${item.height ?? (item.kind === "video" ? 16 : 4)}` }}>
            {item.kind === "video" ? (
              <>
                <video
                  key={node.id}
                  ref={videoRef}
                  src={item.src!}
                  muted={muted}
                  autoPlay
                  loop
                  playsInline
                  onClick={() => {
                    const v = videoRef.current;
                    if (v) void (v.paused ? v.play() : v.pause());
                  }}
                />
                <button
                  className="mute-btn"
                  title={muted ? "Unmute" : "Mute"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMuted((m) => !m);
                  }}
                >
                  {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </>
            ) : (
              <img key={node.id} src={item.src!} alt={item.name} />
            )}
          </div>

          <div className="meta-actions">
            <button className="panel-btn" title="Save this media to disk" onClick={() => void downloadNode(node, item.src)}>
              <Download size={13} /> Download
            </button>
            <button
              className="panel-btn"
              title="Center the canvas on this card"
              onClick={() => {
                const w = node.measured?.width ?? (typeof node.width === "number" ? node.width : 200);
                const h = node.measured?.height ?? (typeof node.height === "number" ? node.height : 300);
                getRf()?.setCenter(node.position.x + w / 2, node.position.y + h / 2, {
                  zoom: Math.max(getRf()?.getZoom() ?? 1, 0.9),
                  duration: 350,
                });
              }}
            >
              <Crosshair size={13} /> Show on canvas
            </button>
            {node && ((node.type === "genImage") || (node.type === "asset" && (node.data as { kind?: string }).kind === "image")) && (
              <button
                className="panel-btn"
                title="Make this image available globally — it lands in the Gallery under this project's name"
                onClick={() => {
                  const proj = useProjects.getState();
                  const project = proj.activeId ? proj.projects[proj.activeId] : undefined;
                  if (!project) return;
                  const d = node.data as { name?: string; blobKey?: string; posterKey?: string; width?: number; height?: number };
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
                  useApp.getState().toast("Published to the Gallery");
                }}
              >
                <Globe size={13} /> Global
              </button>
            )}
            {takeFlags && (
              <>
                <button
                  className={`panel-btn take-pick ${takeFlags[0] === "1" ? "on" : ""}`}
                  title={takeFlags[0] === "1" ? "Unpick this take" : "Pick this take — marks the line done"}
                  onClick={() => node && togglePick(node.id)}
                >
                  <Check size={13} /> {takeFlags[0] === "1" ? "Picked" : "Pick"}
                </button>
                <button
                  className={`panel-btn take-like ${takeFlags[1] === "1" ? "on" : ""}`}
                  title="Like — liked takes never pile up on Rearrange"
                  onClick={() => node && canvasStore.getState().updateNodeData(node.id, { liked: takeFlags[1] !== "1" })}
                >
                  <Heart size={12} fill={takeFlags[1] === "1" ? "currentColor" : "none"} /> {takeFlags[1] === "1" ? "Liked" : "Like"}
                </button>
              </>
            )}
          </div>

          <label className="meta-label">Category</label>
          <input
            className="meta-input"
            placeholder="e.g. hooks, product shots…"
            defaultValue={data.category ?? ""}
            key={`cat-${node.id}`}
            onBlur={(e) => e.target.value !== (data.category ?? "") && commitData(node.id, { category: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
          <ChipRow
            label="Tags"
            placeholder="Add a tag, press Enter"
            values={data.tags ?? []}
            onChange={(tags) => commitData(node.id, { tags })}
          />

          <div className="meta-facts">
            <div>
              <em>Type</em>
              {info!.origin}
            </div>
            {info!.model && (
              <div>
                <em>Model</em>
                {info!.model}
                {info!.extra ? ` · ${info!.extra}` : ""}
              </div>
            )}
            {info!.prompt && (
              <div className="fact-prompt">
                <em>Prompt</em>
                {info!.prompt}
              </div>
            )}
            <div>
              <em>Size</em>
              {item.width ? `${item.width}×${item.height}` : "—"}
              {item.kind === "video" ? ` · ${formatDuration(item.durationSec)}` : ""}
            </div>
            {asset && !asset.ephemeral && (
              <div className="fact-prompt">
                <em>Path</em>
                <span className="loc-line" title={asset.path}>
                  {asset.path}
                  <button className="icon-btn inline" title="Copy path" onClick={() => void navigator.clipboard.writeText(asset.path)}>
                    <Copy size={11} />
                  </button>
                </span>
              </div>
            )}
          </div>

          {noteTexts.length > 0 && (
            <>
              <label className="meta-label">Notes</label>
              <div className="panel-notes">
                {noteTexts.map((t, i) => (
                  <div key={i} className="panel-note">
                    {t}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
