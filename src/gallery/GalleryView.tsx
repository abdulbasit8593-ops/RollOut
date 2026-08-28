/**
 * The Gallery tab — deliberately the Library's twin, but for images: same
 * left rail (folders, filters, categories), same masonry grid, same
 * right-hand details panel with category, tags, facts. Scope pills switch
 * between everything and what this project published.
 */
import { useEffect, useMemo, useState } from "react";
import { Copy, FolderPlus, Heart, Maximize2, RefreshCw, Trash2 } from "lucide-react";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { useGallery, type GalleryItem } from "./galleryStore";
import { gallerySrc } from "./galleryMedia";
import { SizeCtl, useTileSize } from "../media/SizeCtl";

function matches(item: GalleryItem, q: string): boolean {
  if (!q) return true;
  const hay = `${item.name} ${item.tags.join(" ")} ${item.category ?? ""}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).every((part) => hay.includes(part));
}

export function GalleryView() {
  const items = useGallery((s) => s.items);
  const roots = useGallery((s) => s.roots);
  const projectId = useProjects((s) => s.activeId);
  const [scope, setScope] = useState<"global" | "project">("global");
  const [q, setQ] = useState("");
  const [likedOnly, setLikedOnly] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [tileW, setTileW] = useTileSize("gallery", 180);

  useEffect(() => {
    void useGallery.getState().init();
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const it of Object.values(items)) if (it.category) set.add(it.category);
    return [...set].sort();
  }, [items]);

  const list = useMemo(() => {
    return Object.values(items)
      .filter((it) => (scope === "global" ? true : it.source.kind === "published" && it.source.projectId === projectId))
      .filter((it) => (likedOnly ? it.liked : true))
      .filter((it) => (category ? it.category === category : true))
      .filter((it) => matches(it, q))
      .sort((a, b) => Number(!!b.liked) - Number(!!a.liked) || b.addedAt - a.addedAt);
  }, [items, scope, projectId, likedOnly, category, q]);

  const selected = sel ? items[sel] : undefined;

  return (
    <div className="library-view">
      <aside className="lib-sidebar">
        <div className="panel-title">Gallery</div>
        <div className="view-switch">
          <button className={scope === "global" ? "on" : ""} onClick={() => setScope("global")}>
            Global
          </button>
          <button className={scope === "project" ? "on" : ""} onClick={() => setScope("project")}>
            This project
          </button>
        </div>
        <input className="meta-input" placeholder="Search images, tags…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="facet-wrap">
          <button className={`facet-chip ${!likedOnly && !category ? "on" : ""}`} onClick={() => { setLikedOnly(false); setCategory(null); }}>
            All
          </button>
          <button className={`facet-chip ${likedOnly ? "on" : ""}`} onClick={() => setLikedOnly((v) => !v)}>
            ♥ Liked
          </button>
          {categories.map((c) => (
            <button key={c} className={`facet-chip ${category === c ? "on" : ""}`} onClick={() => setCategory(category === c ? null : c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="nav-sub">Folders</div>
        {roots.map((r) => (
          <div key={r.id} className="lib-root-row" title={r.path}>
            <span className="ell">{r.name}</span>
            <button className="lib-mini" title="Remove folder" onClick={() => void useGallery.getState().removeRoot(r.id)}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
        <button className="nav-add" onClick={() => void useGallery.getState().addRoot()}>
          <FolderPlus size={12} /> Add folder
        </button>
        <button className="nav-add" onClick={() => void useGallery.getState().rescan()}>
          <RefreshCw size={12} /> Rescan
        </button>
        <span className="grow" />
        <div className="lib-note">{list.length} image(s)</div>
      </aside>

      <div className="lib-grid-wrap">
        <div className="lib-size-float">
          <SizeCtl value={tileW} onChange={setTileW} />
        </div>
        <div className="lib-grid gallery-columns" style={{ "--tile-w": `${tileW}px` } as React.CSSProperties}>
          {list.map((it) => (
            <GalleryCard key={it.id} item={it} selected={sel === it.id} onSelect={() => setSel(it.id)} />
          ))}
          {list.length === 0 && (
            <div className="lib-note">
              {scope === "project" ? "Nothing published from this project yet." : "Add an image folder, or publish images from a canvas."}
            </div>
          )}
        </div>
      </div>

      {selected && <GalleryDetails item={selected} onClose={() => setSel(null)} />}
    </div>
  );
}

function GalleryCard({ item, selected, onSelect }: { item: GalleryItem; selected: boolean; onSelect: () => void }) {
  const src = gallerySrc(item);
  const ratio = item.width && item.height ? `${item.width} / ${item.height}` : undefined;
  return (
    <div
      className={`gallery-card ${selected ? "on" : ""}`}
      title={item.category ? `${item.name} — ${item.category}` : item.name}
      onClick={onSelect}
      onDoubleClick={() => src && useApp.getState().setFullscreen({ kind: "image", src, name: item.name })}
    >
      {src ? (
        <img
          src={src}
          alt={item.name}
          loading="lazy"
          style={ratio ? { aspectRatio: ratio } : undefined}
          onLoad={(e) => {
            const el = e.currentTarget;
            if (!item.width && el.naturalWidth)
              useGallery.getState().patchItem(item.id, { width: el.naturalWidth, height: el.naturalHeight });
          }}
        />
      ) : (
        <div className="fd-hole" />
      )}
      <button
        className={`gcard-like ${item.liked ? "on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          useGallery.getState().toggleLike(item.id);
        }}
      >
        <Heart size={11} fill={item.liked ? "currentColor" : "none"} />
      </button>
      <button
        className="gcard-fs"
        title="Fullscreen"
        onClick={(e) => {
          e.stopPropagation();
          if (src) useApp.getState().setFullscreen({ kind: "image", src, name: item.name });
        }}
      >
        <Maximize2 size={11} />
      </button>
      {item.source.kind === "published" && <span className="gcard-proj ell">{item.source.projectName}</span>}
    </div>
  );
}

function GalleryDetails({ item, onClose }: { item: GalleryItem; onClose: () => void }) {
  const src = gallerySrc(item);
  const [tag, setTag] = useState("");
  const addTag = () => {
    const t = tag.trim();
    if (t && !item.tags.includes(t)) useGallery.getState().patchItem(item.id, { tags: [...item.tags, t] });
    setTag("");
  };
  return (
    <aside className="side-panel right lib-details gallery-details" style={{ width: 380 }}>
      <div className="panel-head">
        <span className="panel-title ell">{item.name}</span>
        <span className="grow" />
        <button className="icon-btn" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="edit-stage" style={{ aspectRatio: item.width && item.height ? `${item.width} / ${item.height}` : "3 / 4" }}>
        {src && <img src={src} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "contain" }} />}
      </div>
      <div className="panel-actions-row">
        <button
          className={`panel-btn take-like ${item.liked ? "on" : ""}`}
          onClick={() => useGallery.getState().toggleLike(item.id)}
        >
          <Heart size={12} fill={item.liked ? "currentColor" : "none"} /> {item.liked ? "Liked" : "Like"}
        </button>
        <button className="panel-btn" onClick={() => src && useApp.getState().setFullscreen({ kind: "image", src, name: item.name })}>
          <Maximize2 size={13} /> Fullscreen
        </button>
      </div>
      <label className="meta-label">Category</label>
      <input
        className="meta-input"
        placeholder="e.g. hooks, product shots…"
        defaultValue={item.category ?? ""}
        key={`c:${item.id}`}
        onBlur={(e) => useGallery.getState().patchItem(item.id, { category: e.target.value.trim() || undefined })}
      />
      <label className="meta-label">Tags</label>
      <div className="facet-wrap">
        {item.tags.map((t) => (
          <span key={t} className="facet-chip on">
            {t}
            <button
              className="icon-btn inline"
              onClick={() => useGallery.getState().patchItem(item.id, { tags: item.tags.filter((x) => x !== t) })}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        className="meta-input"
        placeholder="Add a tag, press Enter"
        value={tag}
        onChange={(e) => setTag(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && addTag()}
      />
      <div className="meta-facts">
        <div>
          <em>Type</em>
          {item.source.kind === "fs" ? "Scanned image" : "Published from a project"}
        </div>
        <div>
          <em>Size</em>
          {item.width ? `${item.width}×${item.height}` : "—"}
        </div>
        <div className="fact-prompt">
          <em>{item.source.kind === "fs" ? "Path" : "Project"}</em>
          <span className="loc-line" title={item.source.kind === "fs" ? item.source.absPath : item.source.projectName}>
            {item.source.kind === "fs" ? item.source.absPath : item.source.projectName}
            {item.source.kind === "fs" && (
              <button
                className="icon-btn inline"
                title="Copy path"
                onClick={() => void navigator.clipboard.writeText((item.source as { absPath: string }).absPath)}
              >
                <Copy size={11} />
              </button>
            )}
          </span>
        </div>
      </div>
    </aside>
  );
}
