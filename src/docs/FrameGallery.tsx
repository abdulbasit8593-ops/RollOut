/**
 * The frame gallery: pick a start/end frame from the CANVAS's images.
 * Design intent — keyboard-first and zero-friction:
 *   · opens with the SEARCH already focused: whatever you type filters
 *   · ♥ liked filter is ON by default (one click shows everything)
 *   · Tab / Shift+Tab walks the tiles one by one; arrows move too;
 *     Enter picks the highlighted tile; Esc closes
 *   · exact 9:16 tiles, current pick ringed, one click to clear
 */
import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { Heart, Search, X } from "lucide-react";
import { useCanvas } from "../state/canvasStore";
import { usePosterUrl } from "../media/posterUrls";
import { useDocs } from "./docsStore";
import type { AssetNodeData, GenImageData } from "../types";
import type { FrameRef } from "./types";

interface GalleryImage {
  nodeId: string;
  name: string;
  key?: string;
  liked: boolean;
}

function Tile({
  img,
  highlighted,
  current,
  onPick,
}: {
  img: GalleryImage;
  highlighted: boolean;
  current: boolean;
  onPick: () => void;
}) {
  const url = usePosterUrl(img.key);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  return (
    <button
      ref={ref}
      className={`fg-tile ${highlighted ? "hi" : ""} ${current ? "current" : ""}`}
      title={img.name}
      onClick={onPick}
    >
      {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <span className="pr-thumb-empty" />}
      {img.liked && <Heart size={10} className="fg-heart" fill="currentColor" />}
      <span className="fg-name ell">{img.name}</span>
    </button>
  );
}

export function FrameGallery() {
  const target = useDocs((s) => s.framePick);
  const rect = useDocs((s) => s.framePickRect);
  const nodes = useCanvas((s) => s.nodes);
  const [query, setQuery] = useState("");
  const [likedOnly, setLikedOnly] = useState(true);
  const [hi, setHi] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);

  const images = useMemo<GalleryImage[]>(() => {
    const out: GalleryImage[] = [];
    for (const n of nodes) {
      if (n.type === "asset") {
        const d = n.data as AssetNodeData;
        if (d.kind === "image" && d.status === "ready") {
          out.push({ nodeId: n.id, name: d.name, key: d.posterKey ?? d.blobKey, liked: Boolean(d.liked) });
        }
      } else if (n.type === "genImage") {
        const d = n.data as GenImageData & { posterKey?: string };
        if (d.status === "ready") {
          out.push({
            nodeId: n.id,
            name: d.name || "generated image",
            key: d.posterKey ?? d.blobKey,
            liked: Boolean(d.liked),
          });
        }
      }
    }
    return out;
  }, [nodes]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return images
      .filter((i) => (!likedOnly || i.liked) && (!q || i.name.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.liked) - Number(a.liked));
  }, [images, likedOnly, query]);

  useEffect(() => {
    setQuery("");
    setLikedOnly(true);
    setHi(0);
    if (target && boxRef.current && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.fromTo(boxRef.current, { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.15, ease: "power2.out" });
    }
  }, [target]);
  useEffect(() => setHi(0), [query, likedOnly]);

  if (!target) return null;
  const close = () => useDocs.getState().closeFramePick();
  const pick = (img: GalleryImage) =>
    useDocs.getState().setFrame(target, { nodeId: img.nodeId, key: img.key, name: img.name } satisfies FrameRef);

  // anchor under the button; flip above when it would overflow
  const W = 460;
  const H = 380;
  const left = Math.max(8, Math.min((rect?.left ?? innerWidth / 2 - W / 2), innerWidth - W - 8));
  const below = (rect?.bottom ?? 100) + 6;
  const top = below + H > innerHeight - 8 ? Math.max(8, (rect?.top ?? 100) - H - 6) : below;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    if (list.length === 0) return;
    const cols = 4;
    if (e.key === "Tab") {
      e.preventDefault();
      setHi((h) => (h + (e.shiftKey ? -1 : 1) + list.length) % list.length);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setHi((h) => (h + 1) % list.length);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setHi((h) => (h - 1 + list.length) % list.length);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(list.length - 1, h + cols));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - cols));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(list[hi]);
    }
  };

  return (
    <div className="fg-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="fg-box" ref={boxRef} style={{ left, top, width: W }} onKeyDown={onKeyDown}>
        <div className="fg-head">
          <Search size={12} />
          <input
            autoFocus
            className="meta-input grow"
            placeholder="Type to filter canvas images…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className={`facet-chip ${likedOnly ? "on" : ""}`}
            title={likedOnly ? "Showing ♥ liked only — click to show all" : "Show ♥ liked only"}
            onClick={() => setLikedOnly((v) => !v)}
          >
            <Heart size={10} fill={likedOnly ? "currentColor" : "none"} /> Liked
          </button>
          <button className="icon-btn" title="Clear this frame" onClick={() => useDocs.getState().setFrame(target, null)}>
            <X size={13} />
          </button>
        </div>
        <div className="fg-grid">
          {list.map((img, i) => (
            <Tile key={img.nodeId} img={img} highlighted={i === hi} current={false} onPick={() => pick(img)} />
          ))}
          {list.length === 0 && (
            <div className="lib-note">
              {likedOnly
                ? "The ♥ filter is on and nothing is liked yet — click Liked to show every canvas image."
                : "No images on the canvas match."}
            </div>
          )}
        </div>
        <div className="fg-hint">Tab cycles · arrows move · Enter picks · Esc closes</div>
      </div>
    </div>
  );
}
