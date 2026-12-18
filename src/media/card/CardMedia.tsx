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
 *
 * Off the canvas (the Studio's Media pane, the Documents clip card, the
 * Library grid) the same layer runs with `zoomAware={false}`, its OWN
 * scheduler `owner` (never a bare node id: the hidden canvas keeps its cards
 * mounted, and one owner's declare replaces the other's) and a CONTROLLED
 * `hovered` from the surface — the app hover slot and the hover intent are
 * the canvas's. Each surface keeps its own video slot (`studio.hover`,
 * `docs.card`, `library.hover`).
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useApp } from "../../state/appStore";
import { useMediaUrl } from "../useMediaUrl";
import { useVideoSlot } from "../useVideoSlot";
import { clocks } from "../../kernel/media/playClock";
import { term } from "../../plugins/terminal/store";
import { attachPlaybackLoop } from "../playbackLoop";
import { cardHover } from "./cardHover";
import { CardPictureView, useCardPicture } from "./CardPicture";
import { CardWave } from "./CardWave";
import type { CardMediaSource } from "./cardMediaOf";
import type { NeedPriority } from "../../kernel/media/scheduler";

export type CardVideoSurface = "canvas.hover" | "studio.hover" | "docs.card" | "library.hover";

export interface CardMediaProps {
  nodeId: string;
  /** the scheduler owner and the hover clock's source id (default `nodeId`); a surface off the canvas names its own */
  owner?: string;
  /** a CONTROLLED hover (a surface off the canvas): the app hover slot and the hover intent are not read or fed */
  hovered?: boolean;
  /** the picture's key names no bytes (called once per key) */
  onPictureMissing?: () => void;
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
function LiveVideo({ sourceId, src, poster, surface }: { sourceId: string; src: string; poster: string | null; surface: CardVideoSurface }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let alive = true;
    let shown = false;
    delete v.dataset.shown;
    v.muted = true;
    const reveal = () => {
      if (!alive || shown) return;
      shown = true;
      v.dataset.shown = "";
    };
    const revealIfReady = () => {
      if (v.readyState >= 2) reveal();
    };
    const tryPlay = () => {
      if (!alive || !v.paused) return;
      v.muted = true;
      try {
        void Promise.resolve(v.play()).catch((err: unknown) => {
          if (!alive || (err instanceof DOMException && err.name === "AbortError")) return;
          term.warn("media", `hover video play blocked on ${surface}: ${err instanceof Error ? err.message : String(err)}`);
        });
      } catch (err) {
        term.warn("media", `hover video play failed on ${surface}: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    const onError = () => {
      const code = v.error?.code ?? 0;
      const msg = v.error?.message || `MediaError ${code}`;
      term.warn("media", `hover video failed to load on ${surface} (code ${code}): ${msg}`, src);
    };
    const rv = v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number; cancelVideoFrameCallback?: (h: number) => void };
    let handle: number | null = null;
    if (typeof rv.requestVideoFrameCallback === "function") handle = rv.requestVideoFrameCallback(reveal);
    // Keep playing/timeupdate fallbacks alongside rVFC so a video never stays hidden at opacity 0 if rVFC is skipped
    v.addEventListener("playing", revealIfReady);
    v.addEventListener("timeupdate", revealIfReady);
    v.addEventListener("loadeddata", tryPlay, { once: true });
    v.addEventListener("canplay", tryPlay, { once: true });
    v.addEventListener("error", onError);
    if (v.readyState >= 2 && !v.paused) reveal();
    else tryPlay();
    // the hover clock: this card's source seconds while it plays (rVFC-paced, only between play and pause)
    const driver = clocks.hover.drive(`card:${surface}`, sourceId);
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
      v.removeEventListener("playing", revealIfReady);
      v.removeEventListener("timeupdate", revealIfReady);
      v.removeEventListener("loadeddata", tryPlay);
      v.removeEventListener("canplay", tryPlay);
      v.removeEventListener("error", onError);
      detach();
      driver.release();
    };
  }, [sourceId, src, surface]);
  return <video ref={ref} className="card-live" poster={poster ?? undefined} src={src} muted loop playsInline autoPlay preload="auto" disablePictureInPicture />;
}

export function CardMedia(p: CardMediaProps) {
  const s = p.source;
  const surface = p.surface ?? "canvas.hover";
  if (s.wave && s.kind === "audio") {
    return (
      <div className={`card-media${p.className ? ` ${p.className}` : ""}`} data-kind="audio">
        <CardWave nodeId={p.nodeId} owner={p.owner ? `${p.owner}#wave` : undefined} handle={s.sound} durationSec={s.durationSec ?? 0} trim={s.trim ?? undefined} mark={p.waveMark !== false} />
        {p.children}
      </div>
    );
  }
  return <CardMediaPicture {...p} surface={surface} />;
}

function CardMediaPicture(p: CardMediaProps & { surface: CardVideoSurface }) {
  const s = p.source;
  const owner = p.owner ?? p.nodeId;
  const controlled = p.hovered !== undefined;
  const pic = useCardPicture({
    owner,
    sourceKey: s.pictureKey,
    avgColor: s.avgColor,
    cssLongEdge: p.cssLongEdge,
    zoomAware: p.zoomAware ?? true,
    adjust: s.adjust,
    repair: s.repair,
    priority: p.priority,
    fit: s.fit,
    onMissing: p.onPictureMissing,
  });
  const canHover = s.hover === "video" && s.ready && s.clip !== null;
  const appHovered = useApp((st) => !controlled && st.hover?.nodeId === p.nodeId);
  const hovered = controlled ? p.hovered === true : appHovered;
  const live = canHover && hovered && pic.tier !== "color";
  const clipUrl = useMediaUrl(live ? s.clip : null);
  const mounted = live && !!clipUrl;
  useVideoSlot(p.surface, mounted); // rule 6: the one hovered card's <video>

  // the hover intent sees every real pointer move over the card (clientX / clientY — a card sliding under a still pointer is not a move)
  const intent = canHover && !controlled && p.feedHover !== false ? cardHover() : null;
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
      {mounted && clipUrl && <LiveVideo key={clipUrl} sourceId={owner} src={clipUrl} poster={pic.shown} surface={p.surface} />}
      {p.children}
    </div>
  );
}
