/**
 * The Gallery inspector — the canvas's image dock, docked on the RIGHT and
 * collapsed to a slim rail by default. It replaces the old S/E panel.
 *
 * Contents: every distinct image on this canvas (duplicate frame-clones
 * fold into one tile, with a small count of how many gens use it as the
 * START frame) followed by the Gallery's images. Right-click a tile to set
 * it as the start/end frame or add it as an ingredient on the selected
 * video generators (one duplicate per gen, as always). Double-click drops
 * the image onto the canvas. Selecting frame slots elsewhere auto-opens it.
 */
import { useEffect, useMemo } from "react";
import { Images, Maximize2, X } from "lucide-react";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { useGallery, canvasImages, type CanvasImage, type GalleryItem } from "../gallery/galleryStore";
import { canvasImageSrc, gallerySrc, nodeSizeFor, probeImageDims } from "../gallery/galleryMedia";
import { assignFrame, assignFrameFromSpec, type FrameSpec } from "../panels/LeftPanel";
import { SizeCtl, useTileSize } from "../media/SizeCtl";
import { getRf } from "./rfInstance";

const SEP = "\u241E";

function specOfCanvasImage(img: CanvasImage): FrameSpec {
  return { name: img.name, blobKey: img.blobKey, posterKey: img.posterKey, path: img.path };
}

function specOfGalleryItem(it: GalleryItem): FrameSpec {
  if (it.source.kind === "fs") return { name: it.name, path: it.source.absPath, width: it.width, height: it.height };
  return { name: it.name, blobKey: it.source.blobKey, posterKey: it.source.posterKey, width: it.width, height: it.height };
}

function tileMenu(e: React.MouseEvent, spec: FrameSpec, onCanvasNodeId?: string) {
  e.preventDefault();
  e.stopPropagation();
  useApp.getState().openCtxMenu({
    x: e.clientX,
    y: e.clientY,
    items: [
      {
        label: "Set as START frame (selected gens)",
        run: () => (onCanvasNodeId ? assignFrame(onCanvasNodeId, "first") : assignFrameFromSpec(spec, "first")),
      },
      {
        label: "Set as END frame (selected gens)",
        run: () => (onCanvasNodeId ? assignFrame(onCanvasNodeId, "last") : assignFrameFromSpec(spec, "last")),
      },
      { label: "Add as ingredient (selected gens)", run: () => assignFrameFromSpec(spec, "ingredient") },
      { label: "Add to canvas", run: () => void addToCanvas(spec) },
    ],
  });
}

async function addToCanvas(spec: FrameSpec) {
  // learn the image's REAL dimensions first — the node then honors them
  let w = spec.width;
  let h = spec.height;
  if (!w || !h) {
    const src = canvasImageSrc(spec);
    const dims = src ? await probeImageDims(src) : null;
    if (dims) {
      w = dims.w;
      h = dims.h;
    }
  }
  const size = nodeSizeFor(w, h);
  const rf = getRf();
  const center = rf ? rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) : { x: 200, y: 200 };
  const store = canvasStore.getState();
  store.snapshot();
  store.mutate(
    (d) => ({
      nodes: [
        ...d.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
        {
          id: `asset_${Math.random().toString(36).slice(2, 9)}`,
          type: "asset",
          position: center,
          width: size.w,
          height: size.h,
          selected: true,
          data: {
            kind: "image",
            status: "ready",
            name: spec.name,
            path: spec.path ?? "",
            blobKey: spec.blobKey,
            posterKey: spec.posterKey,
            width: w,
            height: h,
          },
        } as never,
      ],
      edges: d.edges,
    }),
    { snapshot: false },
  );
}

export function GalleryDock() {
  const open = useApp((s) => s.galleryDockOpen);
  const [tileW, setTileW] = useTileSize("gallerydock", 108);
  const items = useGallery((s) => s.items);

  useEffect(() => {
    void useGallery.getState().init();
  }, []);

  // distinct canvas images with usage counts — via a primitive selector
  const joined = useCanvas((s) =>
    canvasImages(s.nodes, s.edges as never)
      .map((c) => [c.nodeId, c.identity, c.name, c.blobKey ?? "", c.posterKey ?? "", c.path ?? "", c.liked ? 1 : 0, c.startUses].join("\u0001"))
      .join(SEP),
  );
  const canvasList = useMemo<CanvasImage[]>(
    () =>
      joined
        ? joined.split(SEP).map((row) => {
            const [nodeId, identity, name, blobKey, posterKey, path, liked, startUses] = row.split("\u0001");
            return {
              nodeId,
              identity,
              name,
              blobKey: blobKey || undefined,
              posterKey: posterKey || undefined,
              path: path || undefined,
              liked: liked === "1",
              startUses: Number(startUses),
            };
          })
        : [],
    [joined],
  );

  const galleryList = useMemo(
    () => Object.values(items).sort((a, b) => Number(!!b.liked) - Number(!!a.liked) || b.addedAt - a.addedAt),
    [items],
  );

  if (!open) {
    return (
      <button className="gdock-tab" title="Gallery inspector — frames & ingredients" onClick={() => useApp.getState().setGalleryDockOpen(true)}>
        <Images size={15} />
      </button>
    );
  }

  return (
    <aside className="gdock">
      <div className="gdock-head">
        <Images size={13} />
        <span className="panel-title">Gallery</span>
        <span className="grow" />
        <SizeCtl value={tileW} onChange={setTileW} />
        <button className="icon-btn" title="Collapse" onClick={() => useApp.getState().setGalleryDockOpen(false)}>
          <X size={13} />
        </button>
      </div>
      <div className="lib-note gdock-hint">Right-click a tile → start/end frame or ingredient · double-click adds it to the canvas.</div>
      <div className="gdock-body" style={{ "--tile-w": `${tileW}px` } as React.CSSProperties}>
        {canvasList.length > 0 && <div className="nav-sub">On this canvas</div>}
        <div className="gdock-grid">
          {canvasList.map((img) => (
            <CanvasTile key={img.identity} img={img} />
          ))}
        </div>
        <div className="nav-sub">Gallery</div>
        <div className="gdock-grid">
          {galleryList.map((it) => (
            <GalleryTile key={it.id} item={it} />
          ))}
          {galleryList.length === 0 && <div className="nav-note">The Gallery is empty — add folders or publish images.</div>}
        </div>
      </div>
    </aside>
  );
}

function CanvasTile({ img }: { img: CanvasImage }) {
  const src = canvasImageSrc(img);
  const spec = specOfCanvasImage(img);
  return (
    <div
      className="gdock-tile"
      title={img.name}
      onContextMenu={(e) => tileMenu(e, spec, img.nodeId)}
      onDoubleClick={() => void addToCanvas(spec)}
    >
      {src ? <img src={src} alt={img.name} loading="lazy" /> : <div className="fd-hole" />}
      {img.startUses > 0 && (
        <span className="gdock-uses" title={`Used as START frame by ${img.startUses} generator(s)`}>
          {img.startUses}
        </span>
      )}
      <button
        className="gcard-fs"
        title="Fullscreen"
        onClick={(e) => {
          e.stopPropagation();
          if (src) useApp.getState().setFullscreen({ kind: "image", src, name: img.name });
        }}
      >
        <Maximize2 size={10} />
      </button>
    </div>
  );
}

function GalleryTile({ item }: { item: GalleryItem }) {
  const src = gallerySrc(item);
  const spec = specOfGalleryItem(item);
  return (
    <div className="gdock-tile" title={item.name} onContextMenu={(e) => tileMenu(e, spec)} onDoubleClick={() => void addToCanvas(spec)}>
      {src ? <img src={src} alt={item.name} loading="lazy" /> : <div className="fd-hole" />}
    </div>
  );
}
