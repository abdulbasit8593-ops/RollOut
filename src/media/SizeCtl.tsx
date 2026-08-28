/** The tile-size slider every media grid shares. Width in px drives a CSS
 *  variable; tiles keep their own aspect-ratio, so nothing distorts. */
import { useState } from "react";

export function useTileSize(surface: string, def: number): [number, (w: number) => void] {
  const key = `bcv:tiles:${surface}`;
  const [w, setW] = useState(() => Number(localStorage.getItem(key)) || def);
  return [
    w,
    (next: number) => {
      setW(next);
      localStorage.setItem(key, String(next));
    },
  ];
}

export function SizeCtl({ value, onChange }: { value: number; onChange: (w: number) => void }) {
  return (
    <label className="size-ctl" title="Tile size">
      <input type="range" min={72} max={320} step={4} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
