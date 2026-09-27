/**
 * The Word-timeline card (PY-3): a VIDEO card — the source's poster, a hover
 * preview like every video card (rule 6: one decoder) — with the word
 * timeline under the picture; the lit word follows the hover preview's time.
 * Header: the language and the word count; buttons: copy the SRT, fullscreen.
 */
import { memo, useContext, useEffect, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { ArrowsOutIcon } from "@phosphor-icons/react/dist/csr/ArrowsOut";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { NoteAnchor, NoteBadge } from "../../../canvas/nodes/noteBits";
import { LodContext } from "../../../canvas/LodContext";
import { useApp } from "../../../state/appStore";
import { CardPicture } from "../../../media/card/CardPicture";
import { cardMediaOf } from "../../../media/card/cardMediaOf";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { useVideoSlot } from "../../../media/useVideoSlot";
import { handleOf } from "../../../kernel/media/pool";
import { run } from "../../../commands/ui";
import { WordTimeline } from "./WordTimeline";
import type { Word } from "../transcript";

interface Data {
  name?: string;
  posterKey?: string;
  blobKey?: string;
  path?: string;
  ephemeral?: boolean;
  avgColor?: string;
  durationSec?: number;
  mediaDurationSec?: number;
  language?: string;
  words?: Word[];
  model?: string;
  vocalsSeparated?: boolean;
}

function PyTranscriptNodeInner({ id, type, data, selected, width, height }: NodeProps) {
  const d = data as Data;
  const lowDetail = useContext(LodContext);
  // the picture through the card media layer (the poster at the card's tier, decoded before it shows, the colour on error)
  const media = cardMediaOf({ id, type, data: data as Record<string, unknown> });
  const handle = handleOf(d);
  const hovered = useApp((s) => s.hover?.nodeId === id);
  const clipUrl = useMediaUrl(hovered ? handle : null);
  useVideoSlot("canvas.hover", hovered && !!clipUrl && !lowDetail); // rule 6
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [t, setT] = useState(0);
  const words = d.words ?? [];
  // the lit word follows the hover preview at ~15 Hz; the strip rests at 0 when nothing plays
  useEffect(() => {
    if (!hovered) {
      setT(0);
      return;
    }
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last > 66) {
        last = now;
        const v = videoRef.current;
        if (v) setT(v.currentTime);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hovered]);
  if (lowDetail) return <div className="asset-lod" style={{ background: d.avgColor ?? "#3a3a3a" }} />;
  const onEnter = () => {
    const app = useApp.getState();
    if (app.interacting) return;
    app.setHover({ nodeId: id });
  };
  const onLeave = () => {
    const app = useApp.getState();
    if (app.hover?.nodeId === id) app.setHover(null);
  };
  const copySrt = () =>
    void run("py.transcriptSrt", { nodeId: id }).then((r) => {
      if (r.ok) {
        void navigator.clipboard.writeText((r.value as { srt: string }).srt);
        useApp.getState().toast("Subtitles copied (SRT)");
      }
    });
  return (
    <div className={`${selected ? "rf-selected" : ""} py-transcript-wrap`} style={{ width: "100%", height: "100%" }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
      <NoteAnchor />
      <NoteBadge nodeId={id} />
      <div className="asset-card py-transcript" title={d.name}>
        <div className="py-transcript-head nodrag">
          <ClosedCaptioningIcon size={13} />
          <span className="ell">{d.name}</span>
          <span className="py-chip">{d.language ?? "?"}</span>
          <span className="py-chip">{words.length} words</span>
          {d.vocalsSeparated && <span className="py-chip" title="the vocals were separated from the music before transcribing (Demucs)">vocals</span>}
          <span className="grow" />
          <button className="icon-btn" title="Copy the subtitles as SRT" onClick={copySrt}>
            <ClosedCaptioningIcon size={12} weight="fill" />
          </button>
          <button className="icon-btn" title="Fullscreen" onClick={() => void run("media.fullscreen", { nodeId: id })}>
            <ArrowsOutIcon size={12} />
          </button>
        </div>
        <div className="py-transcript-pic">
          {hovered && clipUrl ? (
            <video ref={videoRef} className="poster" src={clipUrl} muted autoPlay loop playsInline />
          ) : (
            <CardPicture owner={id} sourceKey={media.pictureKey} avgColor={media.avgColor} cssLongEdge={Math.max(width ?? 0, height ?? 0) || 320} zoomAware repair={media.repair} fit="contain" />
          )}
        </div>
        <WordTimeline words={words} durationSec={d.mediaDurationSec ?? d.durationSec ?? 0} t={t} />
      </div>
      <Handle type="target" position={Position.Left} id="in" className="tiny-handle" />
      <Handle type="source" position={Position.Right} id="out" className="media-out-handle" title="This card is a video — connect it like any clip" />
    </div>
  );
}

export const PyTranscriptNode = memo(PyTranscriptNodeInner);
