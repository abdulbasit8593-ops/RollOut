/**
 * CardMedia (the card media standard R2): everything a card's body shows —
 * its still (CardPicture), or for a sound card its waveform (CardWave), the
 * hover video on top, and the card's badges as children above both. A node
 * component renders media ONLY through this layer.
 *
 * The hover video:
 * - starts after the hover intent (150 ms over the card with a real pointer
 *   move after the last wheel, never during a gesture — cardHover), which
 *   writes the one hover slot, so at most one card plays;
 * - mounts OVER the picture at opacity 0 with `poster=` the picture it
 *   covers, and is revealed on its first decoded frame
 *   (`requestVideoFrameCallback`; the `playing` event where that is missing)
 *   — the picture underneath never unmounts, so a hover never blanks;
 * - reports its decoder slot (`canvas.hover` by default — rule 6 / I17) and
 *   drives `clocks.hover` with the card's id while it plays (the transcript
 *   card's word strip reads it).
 * The clip URL is resolved only while the card is live (`useMediaUrl` of a
 * handle is allowed here and nowhere else on a card).
 *
 * The root carries `data-kind` (video / image / audio — the media the card
 * shows), so CSS, the smoke and the bench tell the kinds apart without a
 * node type.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useApp } from "../../state/appStore";
import { useMediaUrl } from "../useMediaUrl";
import { useVideoSlot } from "../useVideoSlot";
import { clocks } from "../../kernel/media/playClock";
import { attachPlaybackLoop } from "../playbackLoop";
import { cardHover } from "./cardHover";
import { CardPictureView, useCardPicture } from "./CardPicture";
import { CardWave } from "./CardWave";
import type { CardMediaSource } from "./cardMediaOf";
import type { NeedPriority } from "../../kernel/media/scheduler";

export type CardVideoSurface = "canvas.hover" | "studio.hover" | "docs.card";

export interface CardMediaProps {
  nodeId: string;
  source: CardMediaSource;
  /** the box's long edge in CSS px */
  cssLongEdge: number;
  /** the video-slot surface (default canvas.hover) */
  surface?: CardVideoSurface;
  /** read the settled canvas zoom for the tier (default true — false off the canvas) */
  zoomAware?: boolean;
  priority?: NeedPriority;
  /** feed the app hover intent from this layer (default true); the node shell feeds it for the whole card and passes false */
  feedHover?: boolean;
  /** a sound card's "AUDIO" corner mark (default true); the node shell passes false — its header names the card */
  waveMark?: boolean;
  children?: ReactNode;
  className?: string;
}

/** the live layer's markup state: revealed once the first frame is decoded */
function LiveVideo({ nodeId, src, poster, surface }: { nodeId: string; src: string; poster: string | null; surface: CardVideoSurface }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let alive = true;
    const reveal = () => {
      if (alive) v.dataset.shown = "";
    };
    const rv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number; cancelVideoFrameCallback?: (h: number) => void };
    let handle: number | null = null;
    if (typeof rv.requestVideoFrameCallback === "function") handle = rv.requestVideoFrameCallback(reveal);
    else v.addEventListener("playing", reveal, { once: true });
    // the hover clock: this card's source seconds while it plays (rVFC-paced, only between play and pause)
    const driver = clocks.hover.drive(`card:${surface}`, nodeId);
    const detach = attachPlaybackLoop(v, {
      raf: (cb) => requestAnimationFrame(() => cb()),
      caf: (h) => cancelAnimationFrame(h),
      window: () => ({ inSec: 0, outSec: Number.POSITIVE_INFINITY }),
      loop: () => true,
      driver,
    });
    return () => {
      alive = false;
      if (handle !== null) rv.cancelVideoFrameCallback?.(handle);
      v.removeEventListener("playing", reveal);
      detach();
      driver.release();
    };
  }, [nodeId, src, surface]);
  return <video ref={ref} className="card-live" poster={poster ?? undefined} src={src} muted loop playsInline autoPlay preload="auto" disablePictureInPicture />;
}

export function CardMedia(p: CardMediaProps) {
  const s = p.source;
  const surface = p.surface ?? "canvas.hover";
  if (s.wave && s.kind === "audio") {
    return (
      <div className={`card-media${p.className ? ` ${p.className}` : ""}`} data-kind="audio">
        <CardWave nodeId={p.nodeId} handle={s.sound} durationSec={s.durationSec ?? 0} trim={s.trim ?? undefined} mark={p.waveMark !== false} />
        {p.children}
      </div>
    );
  }
  return <CardMediaPicture {...p} surface={surface} />;
}

function CardMediaPicture(p: CardMediaProps & { surface: CardVideoSurface }) {
  const s = p.source;
  const pic = useCardPicture({
    owner: p.nodeId,
    sourceKey: s.pictureKey,
    avgColor: s.avgColor,
    cssLongEdge: p.cssLongEdge,
    zoomAware: p.zoomAware ?? true,
    adjust: s.adjust,
    repair: s.repair,
    priority: p.priority,
    fit: s.fit,
  });
  const canHover = s.hover === "video" && s.ready && s.clip !== null;
  const hovered = useApp((st) => st.hover?.nodeId === p.nodeId);
  const live = canHover && hovered && pic.tier !== "color";
  const clipUrl = useMediaUrl(live ? s.clip : null);
  const mounted = live && !!clipUrl;
  useVideoSlot(p.surface, mounted); // rule 6: the one hovered card's <video>

  // the hover intent sees every real pointer move over the card (clientX / clientY — a card sliding under a still pointer is not a move)
  const intent = canHover && p.feedHover !== false ? cardHover() : null;
  const handlers = intent
    ? {
        onPointerEnter: (e: React.PointerEvent) => intent.enter(p.nodeId, e.clientX, e.clientY),
        onPointerMove: (e: React.PointerEvent) => intent.move(p.nodeId, e.clientX, e.clientY),
        onPointerLeave: () => intent.leave(p.nodeId),
      }
    : {};
  useEffect(() => (intent ? () => intent.leave(p.nodeId) : undefined), [intent, p.nodeId]);

  return (
    <div className={`card-media${p.className ? ` ${p.className}` : ""}`} data-kind={s.kind ?? undefined} {...handlers}>
      <CardPictureView model={pic} avgColor={s.avgColor} fit={s.fit} />
      {mounted && clipUrl && <LiveVideo nodeId={p.nodeId} src={clipUrl} poster={pic.shown} surface={p.surface} />}
      {p.children}
    </div>
  );
}
