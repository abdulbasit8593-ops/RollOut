/**
 * CardPicture (the card media standard R1/R2): a card's still — ONE
 * persistent `<img>` over the card's average colour.
 *
 * - The tier (`pictureTier`: colour / the 480 px thumbnail / the 1280
 *   poster) comes from the box's size, the SETTLED zoom (on the canvas) and
 *   the device pixels, with hysteresis — so it never changes mid-gesture.
 * - The `<img>` is never `loading="lazy"` (the canvas decides what mounts)
 *   and never unmounts: a new src is swapped in only after `decode()` of that
 *   src resolved (`createSwap`), so a tier change, a thumbnail arrival or a
 *   graded picture never paints an empty frame. The colour tier HIDES the
 *   same element (CSS on `[data-tier=color]`), so zooming back in re-uses the
 *   decoded picture.
 * - The picture is a scheduler need (`usePicture`) at the card's priority;
 *   an effective grade asks for the graded tier too (in memory only, I16).
 * - A picture that cannot be shown (missing bytes, an undecodable file, an
 *   `<img>` error) leaves the colour — and, for a video with clip bytes,
 *   declares a `posterRepair` need (the clip's first frame becomes the
 *   poster; every card of that poster re-reads it).
 *
 * `useCardPicture` is the logic, shared with CardMedia (whose hover video
 * takes the shown picture as its `poster=`); `CardPictureView` is the markup.
 * `CardPictureImg` is the same picture as ONE `<img>` with no wrapper — the
 * caller places, sizes and turns it (a sequence card's fanned deck, where a
 * still card's DOM budget counts every element).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { PRIORITY, type NeedPriority } from "../../kernel/media/scheduler";
import { pictureTier, pixelScale, type PictureTier } from "../tiers";
import { useUiScale } from "../../shell/uiScale";
import { useSettledZoom } from "../../canvas/settledZoom";
import type { AdjustParams } from "../grade/schema";
import type { StoredTier } from "../jobs/pictureJobs";
import { posterRepairJob, posterRepairJobKey } from "../jobs/repairJob";
import { createSwap } from "./swap";
import { useNeeds, usePicture, type PictureAnswer } from "./usePicture";
import { useCardPriority } from "./cardPriority";
import type { CardMediaSource } from "./cardMediaOf";

export interface CardPictureProps {
  /** the scheduler owner (a node id on the canvas, or "<surface>:<id>") */
  owner: string;
  sourceKey: string | null;
  avgColor: string;
  /** the box's long edge in CSS px */
  cssLongEdge: number;
  /** true on the canvas (the settled zoom); false elsewhere (zoom 1) */
  zoomAware?: boolean;
  adjust?: AdjustParams | null;
  repair?: CardMediaSource["repair"];
  /** default: the card's own priority (selected / hovered / visible / near / background) */
  priority?: NeedPriority;
  /** the canvas node whose priority the need takes when `owner` is not a node id (a sequence card's deck poster, owned `seq:<nodeId>:<clipId>`); default `owner` */
  priorityFrom?: string;
  fit?: "cover" | "contain";
  className?: string;
  /** the source key names no bytes (the store answered "missing"): called once per key — the Library re-makes a lost poster */
  onMissing?: () => void;
}

export interface CardPictureModel {
  tier: PictureTier;
  /** the decoded URL the `<img>` shows (null = the colour alone) */
  shown: string | null;
  /** the picture cannot be shown (the colour stays; a repair may run) */
  failed: boolean;
  /** the store has no bytes under the source key (a subset of `failed`) */
  missing: boolean;
  onImgError(): void;
}

/** the URLs whose decode() resolved this session (the newest DECODED_MAX): a remounted picture starts on one at once */
const decoded = new Set<string>();
const DECODED_MAX = 1024;

/** this URL decoded before (in this session) — a remount may show it without waiting */
export function wasDecoded(url: string | null | undefined): url is string {
  return !!url && decoded.has(url);
}

/** the decoder the swap waits for: a detached image's decode() (a success is remembered for remounts) */
export function decodeUrl(url: string): Promise<unknown> {
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  return img.decode().then(() => {
    decoded.delete(url);
    decoded.add(url);
    if (decoded.size > DECODED_MAX) decoded.delete(decoded.values().next().value!);
  });
}

/**
 * What the `<img>` should be asked to show next (pure): a URL once there is one; nothing (the colour) when
 * the card has no picture or its picture is gone; `undefined` = keep what is on screen (a new tier or key is
 * still pending — never an empty frame in between).
 */
export function swapTarget(pic: PictureAnswer, sourceKey: string | null): string | null | undefined {
  if (pic.url) return pic.url;
  if (sourceKey === null || pic.state === "missing" || pic.state === "failed") return null;
  return undefined;
}

/** the stored tier a card reads: the colour tier keeps whatever it showed last (pure) */
export function readTier(tier: PictureTier, lastStored: StoredTier | null): StoredTier | null {
  return tier === "color" ? lastStored : tier;
}

const devicePixelRatioNow = (): number => (typeof window !== "undefined" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);

export function useCardPicture(p: CardPictureProps): CardPictureModel {
  const settled = useSettledZoom();
  const ui = useUiScale();
  const zoom = p.zoomAware ? settled : 1;
  const prevTier = useRef<PictureTier | null>(null);
  const lastStored = useRef<StoredTier | null>(null);
  const tier = pictureTier({ cssLongEdge: p.cssLongEdge, zoom, pixelScale: pixelScale(devicePixelRatioNow(), ui), prev: prevTier.current });
  const stored = readTier(tier, lastStored.current);
  const ownPriority = useCardPriority(p.priorityFrom ?? p.owner);
  const pic = usePicture(stored ? p.sourceKey : null, { tier: stored ?? "color", owner: p.owner, priority: p.priority ?? ownPriority, adjust: p.adjust ?? null });
  useLayoutEffect(() => {
    prevTier.current = tier;
    if (stored) lastStored.current = stored;
  });

  // decode before swap: the <img> only ever changes to a picture that is ready to paint
  // never disposed: StrictMode re-runs effects on the same instance, and a disposed swap would ignore every later set();
  // a decode that resolves after the unmount only notifies subscribers that are gone
  const target = swapTarget(pic, p.sourceKey);
  // a picture that decoded before (a remount: a card body swapping still ↔ live) is shown at once, never after an empty frame
  const swap = useMemo(() => createSwap(decodeUrl, wasDecoded(target) ? target : null), []); // created once per mount: the first target only
  useEffect(() => {
    if (target !== undefined) swap.set(target); // undefined: a pending picture keeps what is on screen
  }, [swap, target]);
  const s = useSyncExternalStore(swap.subscribe, swap.get, swap.get);

  const [errored, setErrored] = useState<string | null>(null);
  const failed = pic.state === "missing" || pic.state === "failed" || s.failed !== null || (errored !== null && errored === s.shown);

  // a picture that cannot be shown: the clip's first frame becomes the poster (once per poster per session)
  const repair = failed && p.repair ? p.repair : null;
  const repairKey = repair ? posterRepairJobKey(repair.posterKey) : "";
  useNeeds(`${p.owner}#repair`, repair ? [posterRepairJob({ nodeId: p.owner, blobKey: repair.blobKey, posterKey: repair.posterKey })] : [], repairKey, PRIORITY.near);

  // the surface's own door for a key whose bytes are gone (once per key; the latest callback)
  const missing = pic.state === "missing" && p.sourceKey !== null;
  const onMissing = useRef(p.onMissing);
  onMissing.current = p.onMissing;
  useEffect(() => {
    if (missing) onMissing.current?.();
  }, [missing, p.sourceKey]);

  return { tier, shown: s.shown, failed, missing, onImgError: () => setErrored(s.shown) };
}

export function CardPictureView({ model, avgColor, fit, className }: { model: CardPictureModel; avgColor: string; fit?: "cover" | "contain"; className?: string }) {
  return (
    <div className={`card-pic${className ? ` ${className}` : ""}`} data-tier={model.tier} data-fit={fit ?? "cover"} style={{ background: avgColor }}>
      <img alt="" decoding="async" draggable={false} src={model.shown ?? undefined} data-empty={model.shown ? undefined : ""} onError={model.onImgError} />
    </div>
  );
}

export function CardPicture(p: CardPictureProps) {
  const model = useCardPicture(p);
  return <CardPictureView model={model} avgColor={p.avgColor} fit={p.fit} className={p.className} />;
}

/**
 * The picture as ONE `<img>` (no wrapper): the caller's `style` places, sizes and turns it; the card's colour is the
 * image's own background until (and whenever) the picture cannot be shown. The same swap, tiers and needs as CardPicture.
 */
export function CardPictureImg(p: CardPictureProps & { style?: CSSProperties }) {
  const model = useCardPicture(p);
  return (
    <img
      className={`card-pic-img${p.className ? ` ${p.className}` : ""}`}
      alt=""
      decoding="async"
      draggable={false}
      src={model.shown ?? undefined}
      data-tier={model.tier}
      data-fit={p.fit ?? "cover"}
      data-empty={model.shown ? undefined : ""}
      onError={model.onImgError}
      style={{ ...p.style, background: p.avgColor }}
    />
  );
}
