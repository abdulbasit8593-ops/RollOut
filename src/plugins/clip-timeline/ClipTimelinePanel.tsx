/**
 * The clip timeline (2026-09-16): the panel under the canvas that shows the
 * ONE selected video card as CapCut-style tracks — captions on top (every
 * word a block; the spoken one lit and named in the header), the picture as
 * a filmstrip with the trim handles, the sound as a waveform — under a
 * ruler, with the shared playhead (`usePlayhead`: the Inspector's preview
 * reports its time; a click or drag here asks it to seek). It scrolls
 * sideways with the wheel and zooms with Ctrl + wheel, like the Studio.
 *
 * Gestures → commands (I18): a trim-handle drag keeps its live value
 * (useLiveEdit, the preview follows) and commits ONE `trim.set` on release
 * (I19); the close button is `ctl.toggle`; the zoom buttons `ctl.zoom`.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { ClosedCaptioningIcon } from "@phosphor-icons/react/dist/csr/ClosedCaptioning";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { MagnifyingGlassMinusIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlassMinus";
import { MagnifyingGlassPlusIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlassPlus";
import { ArrowsOutLineHorizontalIcon } from "@phosphor-icons/react/dist/csr/ArrowsOutLineHorizontal";
import { WaveformIcon } from "@phosphor-icons/react/dist/csr/Waveform";
import { run } from "../../commands/ui";
import { canvasStore, useCanvas } from "../../state/canvasStore";
import { mediaTypeOf } from "../../kernel/registry/inspectorSections";
import { displayName } from "../../canvas/displayName";
import { handleOf } from "../../kernel/media/pool";
import { useMediaUrl } from "../../media/useMediaUrl";
import { usePosterUrl } from "../../media/posterUrls";
import { getPeaks } from "../../media/waveform";
import { clipDuration, effectiveTrim, type ClipEditData } from "../../media/editSchema";
import { useLiveEdit, usePlayhead } from "../../inspector/liveEdit";
import { fmtTime } from "../../inspector/format";
import { useClipTimeline } from "./store";
import { CONTENT_PAD_PX, dragTrim, fitPxPerSec, followScroll, tickStep, wordAt, wordsFor, zoomAbout } from "./model";

const RULER_H = 22;
const LANE = { captions: 34, video: 58, audio: 44 } as const;
const ZOOM_STEP = 1.25;

const round = (v: number, places = 3) => Number(v.toFixed(places));

/** the audio peaks of the clip, drawn across the content width (decoded once per media — waveform.ts caches) */
function WaveStrip({ nodeId, url, durationSec, width, height }: { nodeId: string; url: string | null; durationSec: number; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  useEffect(() => {
    setPeaks(null);
    if (!url || !durationSec) return;
    let alive = true;
    void getPeaks(`node:${nodeId}`, url, durationSec, 0).then((p) => alive && setPeaks(p));
    return () => {
      alive = false;
    };
  }, [nodeId, url, durationSec]);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const w = Math.max(1, Math.floor(width));
    c.width = w;
    c.height = height;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, height);
    if (!peaks || peaks.length === 0) return;
    ctx.fillStyle = getComputedStyle(c).color;
    const n = peaks.length;
    for (let x = 0; x < w; x++) {
      const a = Math.floor((x / w) * n);
      const b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
      let v = 0;
      for (let i = a; i < b && i < n; i++) v = Math.max(v, peaks[i]);
      const bh = Math.max(1, v * (height - 6));
      ctx.fillRect(x, (height - bh) / 2, 1, bh);
    }
  }, [peaks, width, height]);
  return (
    <>
      <canvas ref={ref} className="ctl-wave" style={{ width, height }} />
      {peaks && peaks.length === 0 && <span className="ctl-lane-note">no audio (or the clip is too long to decode)</span>}
      {!peaks && url && <span className="ctl-lane-note">decoding the audio…</span>}
    </>
  );
}

function ClipTimeline({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const nodes = useCanvas((s) => s.nodes);
  const d = (node?.data ?? {}) as ClipEditData & { posterKey?: string; blobKey?: string; path?: string; ephemeral?: boolean; speed?: number; avgColor?: string };
  const duration = clipDuration(d) ?? 0;
  const words = useMemo(() => (node ? wordsFor({ id: node.id, type: node.type, data: node.data as Record<string, unknown> }, nodes as never) : []), [node, nodes]);
  const url = useMediaUrl(handleOf(d));
  const poster = usePosterUrl(d.posterKey ?? d.blobKey);
  const t = usePlayhead((s) => s.t);
  const live = useLiveEdit((s) => (s.live?.nodeId === nodeId ? s.live.trim : undefined));
  const zoomSetting = useClipTimeline((s) => s.pxPerSec);
  const viewportPx = useClipTimeline((s) => s.viewportPx);
  const hoverSec = useClipTimeline((s) => s.hoverSec);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{ kind: "scrub" } | { kind: "trim"; edge: "in" | "out"; trim: { inSec: number; outSec: number } } | null>(null);
  const pxPerSec = zoomSetting ?? fitPxPerSec(viewportPx, duration);
  const contentW = Math.max(viewportPx, duration * pxPerSec + CONTENT_PAD_PX);
  const stored = effectiveTrim(d, duration);
  const trim = drag?.kind === "trim" ? drag.trim : (live ?? stored);
  const trimmed = d.trim !== undefined || drag?.kind === "trim";
  const active = wordAt(words, t);
  const name = node ? displayName({ id: node.id, type: node.type, data: node.data as Record<string, unknown> }, (i) => canvasStore.getState().nodes.find((n) => n.id === i)).text : "";

  // the viewport width feeds the fit zoom (measured on the next frame — never inside the observer, C: RO loop errors)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      useClipTimeline.getState().setViewport(el.clientWidth);
    };
    const ro = new ResizeObserver(() => {
      if (!raf) raf = requestAnimationFrame(measure);
    });
    ro.observe(el);
    measure();
    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  // a new clip: fit it, forget any live trim of the old one
  useEffect(() => {
    useClipTimeline.getState().setZoom(null);
    return () => useLiveEdit.getState().clearLive(nodeId);
  }, [nodeId]);
  // the playhead stays in view while it runs
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || drag) return;
    const next = followScroll(t * pxPerSec, el.scrollLeft, el.clientWidth);
    if (next !== null) el.scrollLeft = next;
  }, [t, pxPerSec, drag]);

  if (!node) return null;
  if (!duration)
    return (
      <div className="ctl">
        <div className="ctl-head">
          <FilmStripIcon size={13} />
          <span className="ctl-name ell">{name}</span>
          <span className="ctl-fact">reading the clip's length from the preview…</span>
          <span className="grow" />
          <button className="icon-btn" title="Collapse the timeline" onClick={() => void run("ctl.toggle", { open: false })}>
            <CaretDownIcon size={13} />
          </button>
        </div>
      </div>
    );
  const secAt = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(duration, (clientX - r.left + el.scrollLeft) / pxPerSec));
  };
  const seek = (sec: number) => {
    usePlayhead.getState().requestSeek(sec);
    usePlayhead.getState().setT(sec);
  };
  const onWheel = (e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const z = zoomAbout(pxPerSec, e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, e.clientX - r.left, el.scrollLeft);
      useClipTimeline.getState().setZoom(z.pxPerSec);
      requestAnimationFrame(() => {
        el.scrollLeft = z.scrollLeft;
      });
      return;
    }
    el.scrollLeft += e.deltaX || e.deltaY; // sideways: the strip is a horizontal thing
    e.preventDefault();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (drag?.kind === "scrub") seek(secAt(e.clientX));
    else if (drag?.kind === "trim") {
      const next = dragTrim(drag.trim, drag.edge, secAt(e.clientX), duration);
      setDrag({ ...drag, trim: next });
      useLiveEdit.getState().setLive(nodeId, { trim: next });
      seek(drag.edge === "in" ? next.inSec : next.outSec);
    } else useClipTimeline.getState().setHover(secAt(e.clientX));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag?.kind === "trim") void run("trim.set", { nodeId, inSec: round(drag.trim.inSec), outSec: round(Math.min(drag.trim.outSec, duration)) });
    setDrag(null);
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
  };
  const startTrim = (e: React.PointerEvent, edge: "in" | "out") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (scrollRef.current as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
    setDrag({ kind: "trim", edge, trim: { ...trim } });
  };
  const ticks = tickStep(pxPerSec);
  const tickEls: { x: number; label: string | null }[] = [];
  for (let s = 0; s <= duration + 1e-9; s += ticks.minor) {
    const major = Math.abs(s / ticks.major - Math.round(s / ticks.major)) < 1e-6;
    tickEls.push({ x: s * pxPerSec, label: major ? fmtTime(s) : null });
  }
  const current = active >= 0 ? words[active] : null;
  const tracksH = (words.length ? LANE.captions : 0) + LANE.video + LANE.audio;
  return (
    <div className="ctl">
      <div className="ctl-head">
        <FilmStripIcon size={13} />
        <span className="ctl-name ell" title={name}>
          {name}
        </span>
        <span className="ctl-fact mono">{fmtTime(t)}</span>
        <span className="ctl-fact">/ {fmtTime(duration)}</span>
        {trimmed && (
          <span className="ctl-fact" title="the trim (In → Out)">
            ✂ {fmtTime(trim.inSec)} → {fmtTime(trim.outSec)}
          </span>
        )}
        {typeof d.speed === "number" && d.speed !== 1 && <span className="ctl-chip">{d.speed}×</span>}
        {words.length > 0 && (
          <span className={`ctl-now${current ? " on" : ""}`} title="the word being spoken">
            <ClosedCaptioningIcon size={12} /> {current ? current.text : "…"}
          </span>
        )}
        <span className="grow" />
        <button className="icon-btn" title="Zoom out (Ctrl + wheel)" onClick={() => void run("ctl.zoom", { factor: 1 / ZOOM_STEP })}>
          <MagnifyingGlassMinusIcon size={13} />
        </button>
        <button className="icon-btn" title="Zoom in (Ctrl + wheel)" onClick={() => void run("ctl.zoom", { factor: ZOOM_STEP })}>
          <MagnifyingGlassPlusIcon size={13} />
        </button>
        <button className="icon-btn" title="Fit the whole clip" onClick={() => void run("ctl.zoom", { fit: true })}>
          <ArrowsOutLineHorizontalIcon size={13} />
        </button>
        <button className="icon-btn" title="Collapse the timeline" onClick={() => void run("ctl.toggle", { open: false })}>
          <CaretDownIcon size={13} />
        </button>
      </div>
      <div className="ctl-body">
        <div className="ctl-labels" style={{ paddingTop: RULER_H }}>
          {words.length > 0 && (
            <div className="ctl-label" style={{ height: LANE.captions }}>
              <ClosedCaptioningIcon size={12} /> Captions
            </div>
          )}
          <div className="ctl-label" style={{ height: LANE.video }}>
            <FilmStripIcon size={12} /> Video
          </div>
          <div className="ctl-label" style={{ height: LANE.audio }}>
            <WaveformIcon size={12} /> Audio
          </div>
        </div>
        <div
          className={`ctl-scroll${drag ? " dragging" : ""}`}
          ref={scrollRef}
          onWheel={onWheel}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => useClipTimeline.getState().setHover(null)}
        >
          <div className="ctl-content" style={{ width: contentW, height: RULER_H + tracksH }}>
            <div
              className="ctl-ruler"
              style={{ height: RULER_H }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                (scrollRef.current as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
                seek(secAt(e.clientX));
                setDrag({ kind: "scrub" });
              }}
            >
              {tickEls.map((k, i) => (
                <div key={i} className={`ctl-tick${k.label ? " major" : ""}`} style={{ left: k.x }}>
                  {k.label && <span>{k.label}</span>}
                </div>
              ))}
            </div>
            {words.length > 0 && (
              <div className="ctl-lane captions" style={{ height: LANE.captions }} onPointerDown={(e) => e.button === 0 && e.target === e.currentTarget && seek(secAt(e.clientX))}>
                {words.map((w, i) => {
                  const left = w.start * pxPerSec;
                  const width = Math.max(3, (w.end - w.start) * pxPerSec - 1);
                  return (
                    <button
                      key={i}
                      className={`ctl-word${i === active ? " on" : i < active ? " past" : ""}`}
                      style={{ left, width }}
                      title={`${w.text} · ${fmtTime(w.start)} → ${fmtTime(w.end)}`}
                      onClick={() => seek(w.start)}
                    >
                      {width > 22 && <span className="ell">{w.text}</span>}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="ctl-lane video" style={{ height: LANE.video }} onPointerDown={(e) => e.button === 0 && e.target === e.currentTarget && seek(secAt(e.clientX))}>
              <div className="ctl-film" style={{ width: duration * pxPerSec, backgroundImage: poster ? `url("${poster}")` : undefined, backgroundColor: d.avgColor }} />
              <div className="ctl-shade" style={{ left: 0, width: trim.inSec * pxPerSec }} />
              <div className="ctl-shade" style={{ left: trim.outSec * pxPerSec, width: Math.max(0, (duration - trim.outSec) * pxPerSec) }} />
              <div className="ctl-trim" style={{ left: trim.inSec * pxPerSec, width: Math.max(2, (trim.outSec - trim.inSec) * pxPerSec) }}>
                <span className="ctl-handle in" title="Drag: the In point" onPointerDown={(e) => startTrim(e, "in")} />
                <span className="ctl-handle out" title="Drag: the Out point" onPointerDown={(e) => startTrim(e, "out")} />
              </div>
            </div>
            <div className="ctl-lane audio" style={{ height: LANE.audio }} onPointerDown={(e) => e.button === 0 && e.target === e.currentTarget && seek(secAt(e.clientX))}>
              <WaveStrip nodeId={nodeId} url={url} durationSec={duration} width={duration * pxPerSec} height={LANE.audio} />
            </div>
            {hoverSec !== null && !drag && <div className="ctl-hover" style={{ left: hoverSec * pxPerSec }} />}
            <div className="ctl-playhead" style={{ left: Math.min(t, duration) * pxPerSec }}>
              <span className="ctl-playhead-cap" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** the panel: nothing without one selected video; a thin bar when collapsed */
export function ClipTimelinePanel() {
  const open = useClipTimeline((s) => s.open);
  const nodeId = useCanvas((s) => {
    const sel = s.nodes.filter((n) => n.selected);
    if (sel.length !== 1) return null;
    const n = sel[0];
    return mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) === "video" ? n.id : null;
  });
  if (!nodeId) return null;
  if (!open)
    return (
      <div className="ctl ctl-collapsed">
        <button className="ctl-reopen" title="Show the clip's timeline" onClick={() => void run("ctl.toggle", { open: true })}>
          <CaretUpIcon size={12} /> Timeline
        </button>
      </div>
    );
  return <ClipTimeline nodeId={nodeId} />;
}
