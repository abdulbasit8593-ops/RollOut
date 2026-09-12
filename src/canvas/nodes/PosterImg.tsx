/**
 * A card's picture that can never show the browser's broken-image glyph
 * (FP3-0): when the bytes behind the URL fail to decode, the card falls back
 * to its average colour — the same flat rectangle the zoomed-out LOD uses.
 */
import { useEffect, useState } from "react";

export function PosterImg({ src, fallback, className = "poster", onFail }: { src: string; fallback?: string; className?: string; onFail?: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (failed) return <div className="asset-lod" style={{ background: fallback ?? "#3a3a3a" }} />;
  return <img className={className} src={src} alt="" draggable={false} loading="lazy" decoding="async" onError={() => {
        setFailed(true);
        onFail?.();
      }} />;
}
