/**
 * The media card's LIVE body (the node standard S5 for assets, rebuild step
 * F2a). A dropped or imported video / image / sound file is drawn by the
 * node SHELL from its manifest (src/canvas/nodeManifests.ts `asset`):
 *
 * - the picture, the hover video (after the 150 ms hover intent, revealed on
 *   its first decoded frame), the grade, a sound file's waveform and the
 *   repair of a picture that fails — CardMedia (src/media/card/), a shell
 *   layer, so a still <-> live swap never remounts the picture;
 * - the file name and the duration chip — the overlay header;
 * - the uploaded / session / dup tags, the note / like / stack badges (the
 *   like BUTTON on a live card, a static heart on a still one), the status
 *   pill (a probe running, a file that could not be read) and the ports.
 *
 * What is left for the body is the card's tooltip: the file name and its
 * pixel size. A still card has no body at all — it is its picture.
 */
import type { LiveBodyProps } from "../shell/types";

/** the card's tooltip: the file name, and the pixel size once the probe knows it (pure) */
export function assetTooltip(d: Readonly<Record<string, unknown>>): string {
  const name = typeof d.name === "string" ? d.name : "";
  const w = typeof d.width === "number" && d.width > 0 ? d.width : null;
  const h = typeof d.height === "number" && d.height > 0 ? d.height : null;
  return w && h ? `${name} — ${w}×${h}` : name;
}

export function AssetLive({ data }: LiveBodyProps) {
  return <div className="asset-live" title={assetTooltip(data)} />;
}
