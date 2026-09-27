/**
 * The timeline editor (FP2-4): the toolbar, the ruler, the track headers and
 * lanes, the clips, the playhead — CapCut's bottom half. Every gesture ends
 * in ONE command: a clip drag or a trim keeps its live offset in local state
 * (I19) and dispatches studio.moveClipTo / studio.trimClip on release; clicks
 * select through studio.select; the split tool dispatches studio.splitClips;
 * the keyboard is the key router's (the studio.timeline / studio.strip
 * surfaces, timeline/surfaces.ts — built from TIMELINE_KEYS). Snapping
 * pulls a dragged edge to the other clips' edges, the markers and the
 * playhead (studio.setSettings toggles it). The ruler's wheel zooms with Ctrl
 * and scrolls without.
 */
import { setPoolDropSink, type DropPreview } from "./poolDrag";
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react/dist/csr/ArrowsClockwise";
import { ArrowUUpLeft } from "@phosphor-icons/react/dist/csr/ArrowUUpLeft";
import { ArrowUUpRight } from "@phosphor-icons/react/dist/csr/ArrowUUpRight";
import { ArrowLeft } from "@phosphor-icons/react/dist/csr/ArrowLeft";
import { ArrowsOutLineHorizontal } from "@phosphor-icons/react/dist/csr/ArrowsOutLineHorizontal";
import { BookmarkSimple } from "@phosphor-icons/react/dist/csr/BookmarkSimple";
import { Cursor } from "@phosphor-icons/react/dist/csr/Cursor";
import { Eye } from "@phosphor-icons/react/dist/csr/Eye";
import { EyeSlash } from "@phosphor-icons/react/dist/csr/EyeSlash";
import { FlipHorizontal } from "@phosphor-icons/react/dist/csr/FlipHorizontal";
import { LinkSimple } from "@phosphor-icons/react/dist/csr/LinkSimple";
import { Lock } from "@phosphor-icons/react/dist/csr/Lock";
import { LockOpen } from "@phosphor-icons/react/dist/csr/LockOpen";
import { Magnet } from "@phosphor-icons/react/dist/csr/Magnet";
import { MagnifyingGlassMinus } from "@phosphor-icons/react/dist/csr/MagnifyingGlassMinus";
import { MagnifyingGlassPlus } from "@phosphor-icons/react/dist/csr/MagnifyingGlassPlus";
import { Plus } from "@phosphor-icons/react/dist/csr/Plus";
import { Scissors } from "@phosphor-icons/react/dist/csr/Scissors";
import { Snowflake } from "@phosphor-icons/react/dist/csr/Snowflake";
import { SpeakerSimpleHigh } from "@phosphor-icons/react/dist/csr/SpeakerSimpleHigh";
import { SpeakerSimpleSlash } from "@phosphor-icons/react/dist/csr/SpeakerSimpleSlash";
import { TextT } from "@phosphor-icons/react/dist/csr/TextT";
import { Trash } from "@phosphor-icons/react/dist/csr/Trash";
import { run } from "../../../commands/ui";
import { promptDialog } from "../../../ui/dialogs";
import { usePosterUrl } from "../../../media/posterUrls";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { isFlatPeaks } from "../../../media/waveform";
import { usePeaks } from "../../../media/card/usePicture";
import { startPointerDrag } from "../pointerDrag";
import { kindFits, TRACK_MAX_H, TRACK_MIN_H } from "./ops";
import { useApp, type CtxMenuItem } from "../../../state/appStore";
import { fmtTime } from "../../../inspector/format";
import { STRIP_SURFACE, TIMELINE_SURFACE } from "./surfaces";
import { manifest } from "../manifest";
import { clipDuration, clipEnd, cutPoints, docDuration, snapTo, type Clip, type TimelineDoc, type Track } from "./model";
import { MAX_PX_PER_SEC, MIN_PX_PER_SEC, livePlayhead, seekTo, useTimeline } from "./store";
import { clocks, type ReadClock } from "../../../kernel/media/playClock";
import { ExportButton, LayoutButton } from "../topActions";

const HEADER_W = 148;
const RULER_H = 26;
/** the tab this editor lives in — from the manifest, never a literal (C20) */
const TAB_ID = manifest.contributes.tabs![0].id;
const LANE_H: Record<Track["kind"], number> = { video: 56, text: 34, audio: 56 }; // 2026-09-17: the audio lane as tall as the video lane — the waveform is the point
/** the lane's height: the user's (a resized header) or the kind's default */
const laneH = (t: Track): number => t.height ?? LANE_H[t.kind];
const SNAP_PX = 8;

/** the ruler's tick step for a zoom, in seconds (1 frame … 1 minute) */
export function tickStep(pxPerSec: number, fps: number): { major: number; minor: number } {
  const candidates = [1 / fps, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const c of candidates) if (c * pxPerSec >= 70) return { major: c, minor: c / (c >= 1 ? 5 : 2) };
  return { major: 300, minor: 60 };
}

type Drag =
  | { kind: "move"; clipId: string; startX: number; originStart: number; originTrack: string; dx: number; trackId: string; snapped: number | null; newTrack: { kind: "video" | "audio"; index: number } | null }
  | { kind: "trim"; clipId: string; edge: "in" | "out"; startX: number; origin: Clip; dSec: number; snapped: number | null }
  | { kind: "scrub"; startX: number };

export interface TimelineEditorProps {
  doc: TimelineDoc;
  /** studio = the Studio tab (Export + Layout icons at the toolbar's tail); canvas = the strip under the canvas (2026-09-17) */
  variant?: "studio" | "canvas";
  /** the + at the toolbar's start: a new sequence (CapCut's "New timeline") */
  onNewSequence?: () => void;
  /** 2026-09-17: the words of the sequence's card, drawn as a lane above the tracks (the spoken one lit; click seeks) */
  captions?: readonly { text: string; start: number; end: number }[];
  /** the canvas strip: while this clock plays `sourceId`, the playhead line (the lit caption, the follow-scroll) reads it —
   *  the Inspector clock in timeline seconds; the committed transport moves the line otherwise */
  lineClock?: { clock: ReadClock; sourceId: string } | null;
  /** every change of the committed playhead while the transport is not playing (a ruler click, a scrub, a key, a pause) — the strip asks the Inspector to follow */
  onSeek?: (sec: number) => void;
}

const CAPTIONS_H = 30;

export function TimelineEditor({ doc, variant = "studio", onNewSequence, captions, lineClock, onSeek }: TimelineEditorProps) {
  const myTab = variant === "canvas" ? "canvas" : TAB_ID; // the tab this editor belongs to — its drop sink lives only while that tab shows
  const keySurface = variant === "canvas" ? STRIP_SURFACE : TIMELINE_SURFACE; // the toolbar's Undo / Redo undo THIS timeline's history, whatever was clicked last
  const visible = useApp((s) => s.view === myTab);
  const view = useTimeline((s) => s.view);
  const selection = useTimeline((s) => s.selection);
  // 2026-09-18 (fps): the editor never subscribes to the PLAYHEAD — a playing sequence moves it sixty times a second and a
  // re-render of the lanes each time is what dropped the Studio to a few frames a second. The line, the lit caption and the
  // follow-scroll are written by hand from the clocks (S9); handlers read the playhead at gesture time (livePlayhead).
  const hoverSec = useTimeline((s) => s.transport.hoverSec);
  const playheadNow = () => livePlayhead(); // the committed playhead, or the Inspector's live one while it plays the strip's card
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const headsRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const pxPerSec = view.pxPerSec;
  const total = Math.max(docDuration(doc), 1);
  // 2026-09-13: the lanes reach the pane's far edge and the track stack sits in the middle — the lanes box is measured
  const [laneBox, setLaneBox] = useState({ w: 0, h: 0 });
  // a pool drag over the lanes: where it would land (the snapline shows it); the drop is ONE studio.addClips
  // a Media drop makes a NEW track where the pointer is: over a lane → a track of that lane's family inserted THERE (video above
  // the main track, audio below); above every lane → a video track on top; below every lane → an audio track at the bottom.
  // The clips start at the pointer's time. The snapline shows the landing time, the target lane the insertion.
  const [poolDrop, setPoolDrop] = useState<{ sec: number; kind: "video" | "audio"; index: number; y: number; preview?: DropPreview } | null>(null);
  const dropTargetAt = (clientY: number): { kind: "video" | "audio"; index: number; y: number } => {
    const el = lanesRef.current;
    const boundary = doc.tracks.findIndex((t) => t.main);
    const lanes = el ? Array.from(el.querySelectorAll<HTMLElement>(".tl-lane")) : [];
    const box = el?.getBoundingClientRect();
    const scrollTop = el?.scrollTop ?? 0;
    const top = box ? box.top - scrollTop : 0;
    for (const [i, lane] of lanes.entries()) {
      const r = lane.getBoundingClientRect();
      if (clientY < r.top) continue;
      if (clientY > r.bottom) continue;
      const t = doc.tracks[i];
      const kind = t?.kind === "audio" ? "audio" : "video";
      // the new track goes ABOVE the hovered lane (a video family) / at its place (audio family): index i, clamped to the kind's zone
      const index = kind === "video" ? Math.min(i, boundary === -1 ? doc.tracks.length : boundary) : Math.max(i, boundary === -1 ? 0 : boundary + 1);
      return { kind, index, y: r.top - top };
    }
    const first = lanes[0]?.getBoundingClientRect();
    if (first && clientY < first.top) return { kind: "video", index: 0, y: first.top - top };
    const last = lanes[lanes.length - 1]?.getBoundingClientRect();
    return { kind: "audio", index: doc.tracks.length, y: last ? last.bottom - top : 0 };
  };
  useLayoutEffect(() => {
    const el = lanesRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // the observer's callback must not change layout in the same frame (Chromium: "ResizeObserver loop completed with undelivered
    // notifications", an uncaught error per frame) — the state lands on the next frame, and only when a number moved
    let raf = 0;
    const measure = () => {
      raf = 0;
      const w = el.clientWidth;
      const h = el.clientHeight;
      setLaneBox((b) => (b.w === w && b.h === h ? b : { w, h }));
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
  const contentW = Math.max((total + 5) * pxPerSec, 600, laneBox.w);
  const tracksH = doc.tracks.reduce((n, t) => n + laneH(t), 0) + (captions && captions.length ? CAPTIONS_H : 0);
  const padTop = Math.max(0, Math.floor((laneBox.h - RULER_H - tracksH) / 2));
  const secAt = (clientX: number): number => {
    const box = lanesRef.current?.getBoundingClientRect();
    if (!box) return 0;
    return Math.max(0, (clientX - box.left + (lanesRef.current?.scrollLeft ?? 0)) / pxPerSec);
  };

  // 2026-09-18: SCRUBBING is one window-level gesture — the ruler or the grip starts it, the window follows the pointer wherever
  // it goes (over the track heads, past the lanes' edges, off the app), the lanes auto-scroll near their edges, and nothing
  // re-renders per move (the playhead line follows the store). A pointer that got "stuck" was the old per-element capture.
  const scrubRef = useRef<{ raf: number; x: number } | null>(null);
  const beginScrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const lanes = lanesRef.current;
    if (!lanes) return;
    lanes.classList.add("scrubbing");
    playheadRef.current?.style.setProperty("--ph-glow", "1");
    const docId = doc.id;
    const step = () => {
      const st = scrubRef.current;
      if (!st) return;
      st.raf = 0;
      const box = lanes.getBoundingClientRect();
      // near an edge: scroll the lanes along, so a scrub can reach beyond the visible stretch
      const edge = 28;
      if (st.x < box.left + edge && lanes.scrollLeft > 0) lanes.scrollLeft = Math.max(0, lanes.scrollLeft - Math.min(24, (box.left + edge - st.x) * 0.6));
      else if (st.x > box.right - edge) lanes.scrollLeft += Math.min(24, (st.x - (box.right - edge)) * 0.6);
      seekTo(secAt(st.x), docId);
      if (st.x < box.left + edge || st.x > box.right - edge) st.raf = requestAnimationFrame(step); // keep scrolling while parked at an edge
    };
    scrubRef.current = { raf: 0, x: e.clientX };
    seekTo(secAt(e.clientX), docId);
    const move = (ev: PointerEvent) => {
      const st = scrubRef.current;
      if (!st) return;
      st.x = ev.clientX;
      if (!st.raf) st.raf = requestAnimationFrame(step);
    };
    const end = () => {
      const st = scrubRef.current;
      if (st?.raf) cancelAnimationFrame(st.raf);
      scrubRef.current = null;
      lanes.classList.remove("scrubbing");
      playheadRef.current?.style.setProperty("--ph-glow", "0");
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("blur", end);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("blur", end);
  };

  // the Media drag (a pointer drag — Tauri swallows HTML5 drag events on Windows) asks this sink where the pointer is;
  // the latest closures live in a ref so the sink registered once always sees the current document
  const sinkRef = useRef({ dropTargetAt, secAt, docId: doc.id });
  sinkRef.current = { dropTargetAt, secAt, docId: doc.id };
  useEffect(() => {
    const inside = (x: number, y: number) => {
      const r = lanesRef.current?.getBoundingClientRect();
      return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    if (!visible) return; // 2026-09-17: two editors may be mounted (the canvas strip stays mounted under other tabs) — only the visible one owns the drag sink
    setPoolDropSink({
      hover: (x, y, preview) => {
        if (!inside(x, y)) {
          setPoolDrop(null);
          return false;
        }
        const target = sinkRef.current.dropTargetAt(y);
        const sec = Math.round(sinkRef.current.secAt(x) * 1000) / 1000;
        setPoolDrop((p) => (p && p.sec === sec && p.kind === target.kind && p.index === target.index ? p : { sec, ...target, preview }));
        return true;
      },
      leave: () => setPoolDrop(null),
      drop: (x, y, nodeIds) => {
        setPoolDrop(null);
        if (!inside(x, y) || nodeIds.length === 0) return;
        const at = { sec: Math.round(sinkRef.current.secAt(x) * 1000) / 1000, ...sinkRef.current.dropTargetAt(y) };
        void run("studio.dropClips", { sequenceId: sinkRef.current.docId, nodeIds, kind: at.kind, index: at.index, atSec: at.sec });
      },
    });
    return () => setPoolDropSink(null);
  }, [visible]);

  // the viewport width for zoom-fit
  useLayoutEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const report = () => useTimeline.getState().setView({ viewportPx: el.clientWidth });
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the playhead line, the lit caption word and the follow-scroll: written by hand, no React render — from the transport
  // clock while it plays this document (S9: the store holds only the COMMIT), from the committed transport otherwise (a
  // store subscription: it changes on pause / seek / end, never per frame) and, on the canvas strip, from the Inspector
  // clock while it plays the card (lineClock)
  const captionsRef = useRef<HTMLDivElement | null>(null);
  const litRef = useRef(-1);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  useEffect(() => {
    const apply = (sec: number, playing = useTimeline.getState().transport.playing) => {
      const ph = playheadRef.current;
      if (ph) ph.style.left = `${sec * pxPerSec}px`;
      const lane = captionsRef.current;
      if (lane && captions && captions.length) {
        let lo = 0;
        let hi = captions.length - 1;
        let idx = -1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const w = captions[mid];
          if (sec < w.start) hi = mid - 1;
          else if (sec > w.end + 0.05) lo = mid + 1;
          else {
            idx = mid;
            break;
          }
        }
        if (idx !== litRef.current) {
          if (litRef.current >= 0) lane.children[litRef.current]?.classList.remove("on");
          if (idx >= 0) lane.children[idx]?.classList.add("on");
          litRef.current = idx;
        }
      }
      const el = lanesRef.current;
      if (el && playing) {
        const x = sec * pxPerSec;
        if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, x - 60);
      }
    };
    litRef.current = -1;
    const lc = lineClock ?? null;
    const f0 = lc?.clock.get();
    const t0 = clocks.transport.get();
    apply(f0 && f0.playing && f0.sourceId === lc!.sourceId ? f0.t : t0.playing && t0.sourceId === doc.id ? t0.t : playheadNow());
    const offStore = useTimeline.subscribe((s, prev) => {
      if (s.transport.playheadSec === prev.transport.playheadSec) return;
      apply(s.transport.playheadSec);
      if (!s.transport.playing) onSeekRef.current?.(s.transport.playheadSec); // a commit while stopped: a seek, a pause, the end
    });
    const offTransport = clocks.transport.subscribe((f) => {
      if (f.playing && f.sourceId === doc.id) apply(f.t, true);
    });
    const offClock = lc
      ? lc.clock.subscribe((f) => {
          if (f.playing && f.sourceId === lc.sourceId) apply(f.t, true);
        })
      : null;
    return () => {
      offStore();
      offTransport();
      offClock?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pxPerSec, captions, doc.id, lineClock]);

  /* ------------------------------------------------------------ pointer gestures */

  const beginMove = (e: ReactPointerEvent, clip: Clip, track: Track) => {
    if (e.button !== 0 || track.locked) return;
    e.stopPropagation();
    const s = useTimeline.getState();
    if (s.view.tool === "split") {
      void run("studio.splitClips", { atSec: secAt(e.clientX), clipIds: [clip.id] });
      return;
    }
    const additive = e.ctrlKey || e.metaKey;
    const already = s.selection.includes(clip.id);
    if (e.shiftKey) void run("studio.select", { clipIds: [clip.id], mode: "add" });
    else if (additive) void run("studio.select", { clipIds: [clip.id], mode: "toggle" });
    else if (!already) void run("studio.select", { clipIds: [clip.id], mode: "set" });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind: "move", clipId: clip.id, startX: e.clientX, originStart: clip.startSec, originTrack: track.id, dx: 0, trackId: track.id, snapped: null, newTrack: null });
  };

  const beginTrim = (e: ReactPointerEvent, clip: Clip, track: Track, edge: "in" | "out") => {
    if (e.button !== 0 || track.locked) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind: "trim", clipId: clip.id, edge, startX: e.clientX, origin: clip, dSec: 0, snapped: null });
  };

  // 2026-09-13: the playhead lights up as the pointer nears it (a CSS variable written straight to the element — no render)
  const glowPlayhead = (clientX: number | null) => {
    const ph = playheadRef.current;
    if (!ph) return;
    if (clientX === null) return ph.style.setProperty("--ph-glow", "0");
    const dist = Math.abs(clientX - ph.getBoundingClientRect().left);
    ph.style.setProperty("--ph-glow", Math.max(0, 1 - dist / 48).toFixed(2));
  };
  const onLaneMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d) {
      glowPlayhead(e.clientX);
      if (doc.settings.previewAxis) useTimeline.getState().setTransport({ hoverSec: secAt(e.clientX) });
      return;
    }
    if (d.kind === "scrub") return; // scrubbing is a window-level gesture (beginScrub) since 2026-09-18
    const dSec = (e.clientX - d.startX) / pxPerSec;
    if (d.kind === "move") {
      const hit = doc.tracks.find((t) => t.clips.some((c) => c.id === d.clipId))!;
      const clip = hit.clips.find((c) => c.id === d.clipId)!;
      let start = Math.max(0, d.originStart + dSec);
      let snapped: number | null = null;
      if (doc.settings.snapping && !e.altKey) {
        const pts = cutPoints(doc, { excludeClipIds: [d.clipId] }).concat(playheadNow());
        const s1 = snapTo(start, pts, SNAP_PX / pxPerSec);
        const s2 = snapTo(start + clipDuration(clip), pts, SNAP_PX / pxPerSec);
        if (s1.snapped !== null) {
          start = s1.sec;
          snapped = s1.sec;
        } else if (s2.snapped !== null) {
          start = s2.sec - clipDuration(clip);
          snapped = s2.sec;
        }
      }
      // which lane is under the pointer
      const lanes = Array.from(lanesRef.current?.querySelectorAll<HTMLElement>("[data-track]") ?? []);
      let trackId = d.trackId;
      let newTrack: { kind: "video" | "audio"; index: number } | null = null;
      lanes.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (e.clientY >= r.top && e.clientY <= r.bottom) {
          const t = doc.tracks.find((x) => x.id === el.dataset.track);
          if (t && !t.locked && kindFits(t.kind, clip.kind)) trackId = t.id; // 2026-09-13: an audio clip may land on a video track
        }
      });
      // 2026-09-18: ABOVE every lane = a new video track on top (a cut piece dragged over its own clip lands there); BELOW every lane = a new audio
      // track at the bottom for a sound clip - what a Media drop already did, now for a clip that is being moved
      const first = lanes[0]?.getBoundingClientRect();
      const last = lanes[lanes.length - 1]?.getBoundingClientRect();
      if (first && e.clientY < first.top - 2) newTrack = { kind: "video", index: 0 };
      else if (last && e.clientY > last.bottom + 2 && clip.kind === "audio") newTrack = { kind: "audio", index: doc.tracks.length };
      setDrag({ ...d, dx: start - d.originStart, trackId: newTrack ? d.originTrack : trackId, snapped, newTrack });
    } else {
      const c = d.origin;
      let sec = d.edge === "in" ? c.startSec + dSec : clipEnd(c) + dSec;
      let snapped: number | null = null;
      if (doc.settings.snapping && !e.altKey) {
        const s1 = snapTo(sec, cutPoints(doc, { excludeClipIds: [c.id] }).concat(playheadNow()), SNAP_PX / pxPerSec);
        if (s1.snapped !== null) {
          sec = s1.sec;
          snapped = s1.sec;
        }
      }
      setDrag({ ...d, dSec: sec - (d.edge === "in" ? c.startSec : clipEnd(c)), snapped });
    }
  };

  const onLaneUp = () => {
    const d = dragRef.current;
    setDrag(null);
    if (!d || d.kind === "scrub") return;
    if (d.kind === "move") {
      const start = Math.max(0, d.originStart + d.dx);
      if (d.newTrack) {
        void run("studio.moveClipTo", { clipId: d.clipId, startSec: Number(start.toFixed(3)), newTrack: d.newTrack });
        return;
      }
      if (Math.abs(d.dx) < 0.001 && d.trackId === d.originTrack) return;
      void run("studio.moveClipTo", { clipId: d.clipId, startSec: Number(start.toFixed(3)), ...(d.trackId !== d.originTrack ? { trackId: d.trackId } : {}) });
    } else {
      if (Math.abs(d.dSec) < 0.001) return;
      const c = d.origin;
      if (d.edge === "in") void run("studio.trimClip", { clipId: c.id, inSec: Number(Math.max(0, c.inSec + d.dSec * c.speed).toFixed(3)) });
      else void run("studio.trimClip", { clipId: c.id, outSec: Number(Math.max(c.inSec + 0.05, c.outSec + d.dSec * c.speed).toFixed(3)) });
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    const el = lanesRef.current;
    if (!el) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const at = secAt(e.clientX);
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      const next = Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, pxPerSec * factor));
      useTimeline.getState().setView({ pxPerSec: next });
      // keep the second under the cursor under the cursor
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, at * next - (e.clientX - el.getBoundingClientRect().left));
      });
      return;
    }
    // 2026-09-13: Shift + wheel scrolls the lanes VERTICALLY; a plain wheel scrolls TIME (horizontally); a trackpad's own horizontal scroll passes
    if (e.shiftKey) {
      el.scrollTop += e.deltaY;
      e.preventDefault();
      return;
    }
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    el.scrollLeft += e.deltaY;
    e.preventDefault();
  };

  /* ------------------------------------------------------------ context menu */

  const clipMenu = (e: React.MouseEvent, clip: Clip, track: Track) => {
    e.preventDefault();
    e.stopPropagation();
    if (!useTimeline.getState().selection.includes(clip.id)) void run("studio.select", { clipIds: [clip.id], mode: "set" });
    const at = secAt(e.clientX);
    const items: CtxMenuItem[] = [
      { label: "Split here (Ctrl+B)", run: () => void run("studio.splitClips", { atSec: at, clipIds: [clip.id] }) },
      { label: "Delete left of here (Q)", run: () => void run("studio.deleteLeft", { atSec: at, clipIds: [clip.id] }) },
      { label: "Delete right of here (W)", run: () => void run("studio.deleteRight", { atSec: at, clipIds: [clip.id] }) },
      { label: "Duplicate (Ctrl+D)", run: () => void run("studio.duplicateClips") },
      { label: "Copy (Ctrl+C)", run: () => void run("studio.copyClips") },
      { label: "Cut (Ctrl+X)", run: () => void run("studio.cutClips") },
      ...(clip.kind === "video" ? [{ label: "Freeze frame here", run: () => void run("studio.freezeFrame", { clipId: clip.id, atSec: at }) }, { label: "Detach audio (Ctrl+Shift+S)", run: () => void run("studio.detachAudio", { clipId: clip.id }) }] : []),
      { label: clip.muted ? "Unmute (Ctrl+M)" : "Mute (Ctrl+M)", run: () => void run("studio.toggleMute", { clipIds: [clip.id] }) },
      { label: clip.enabled ? "Deactivate (V)" : "Activate (V)", run: () => void run("studio.setClipsEnabled", { clipIds: [clip.id], enabled: !clip.enabled }) },
      { label: "Rotate 90° (R)", run: () => void run("studio.rotateClips", { clipIds: [clip.id], degrees: 90 }) },
      { label: "Flip horizontally", run: () => void run("studio.flipClips", { clipIds: [clip.id], axis: "h" }) },
      { label: "Add a keyframe here (Alt+K)", run: () => void run("studio.keyframeHere", { clipId: clip.id }) },
      ...(useTimeline.getState().selection.length > 1 ? [{ label: "Group (Ctrl+G)", run: () => void run("studio.groupClips") }, { label: "Link (Ctrl+L)", run: () => void run("studio.linkClips") }] : []),
      ...(clip.groupId ? [{ label: "Ungroup", run: () => void run("studio.ungroupClips", { clipIds: [clip.id] }) }] : []),
      ...(clip.kind === "compound" ? [{ label: "Open the compound (edit the clips inside)", hint: "double-click", run: () => openCompound(clip.id) }] : []),
      ...(clip.linkedSequenceId ? [{ label: "Open the linked sequence", run: () => void run("studio.openSequence", { sequenceId: clip.linkedSequenceId }) }] : []),
      ...(clip.kind === "compound" ? [{ label: clip.linkedSequenceId ? "Ungroup (breaks the link to its sequence) (Alt+Shift+G)" : "Ungroup the compound clip (Alt+Shift+G)", run: () => void run("studio.explodeCompound", { clipId: clip.id }) }] : [{ label: `Create a compound clip${useTimeline.getState().selection.length > 1 ? ` (${useTimeline.getState().selection.length} clips)` : ""} (Alt+G)`, run: () => void run("studio.makeCompound") }]),
      { label: "Delete (Del)", danger: true, run: () => void run("studio.removeClips", { clipIds: [clip.id] }) },
      { label: "Delete and close the gap", danger: true, run: () => void run("studio.removeClips", { clipIds: [clip.id], ripple: true }) },
    ];
    if (track.locked) return;
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  /* ------------------------------------------------------------ render */

  const ticks = tickStep(pxPerSec, doc.fps);
  const tickEls: { x: number; label: string | null }[] = [];
  for (let t = 0; t <= Math.max(total + 5, contentW / pxPerSec); t += ticks.minor) {
    const major = Math.abs(t / ticks.major - Math.round(t / ticks.major)) < 1e-6;
    tickEls.push({ x: t * pxPerSec, label: major ? fmtTime(t) : null });
  }
  const undoDepth = useTimeline((s) => s.rev); // re-render on every committed step
  // 2026-09-20: a compound clip opens as its own composition (a tab of its own; from the strip: in the Studio)
  const parentName = useTimeline((st) => (doc.sub ? st.docs.find((d) => d.id === doc.sub!.docId)?.name ?? "" : ""));
  const openCompound = (clipId: string) =>
    void run("studio.openCompound", { sequenceId: doc.id, clipId }).then((r) => {
      if (r.ok && variant === "canvas") void run("view.set", { view: "studio" });
    });
  // 2026-09-13: while a clip is dragged onto ANOTHER lane, its box is previewed there at lower opacity (the original stays dashed)
  const dragClip = drag?.kind === "move" && drag.trackId !== drag.originTrack ? doc.tracks.flatMap((x) => x.clips).find((c) => c.id === drag.clipId) ?? null : null;

  return (
    <div className="tl-editor">
      <div className="tl-toolbar">
        {doc.sub && (
          <>
            <ToolButton title={`Back to ${parentName || "the timeline"} — the edits made here are in the compound clip already`} onClick={() => void run("studio.closeCompound", { sequenceId: doc.id })}>
              <ArrowLeft size={15} />
            </ToolButton>
            <span className="tl-sub-crumb ell" title="an opened compound clip: what you change here changes the clip, and only the clip">
              {parentName} ▸ <b>▣ {doc.name}</b>
            </span>
            <span className="tl-sep" />
          </>
        )}
        {onNewSequence && (
          <>
            <ToolButton title="New timeline — a fresh sequence, named for you (double-click its tab to rename)" onClick={onNewSequence}>
              <Plus size={15} />
            </ToolButton>
            <span className="tl-sep" />
          </>
        )}
        <ToolButton title="Undo (Ctrl+Z)" onClick={() => void run("history.undo", { surface: keySurface })} key={`u${undoDepth}`}>
          <ArrowUUpLeft size={15} />
        </ToolButton>
        <ToolButton title="Redo (Ctrl+Shift+Z)" onClick={() => void run("history.redo", { surface: keySurface })}>
          <ArrowUUpRight size={15} />
        </ToolButton>
        <span className="tl-sep" />
        <ToolButton title="Select tool (A)" on={view.tool === "select"} onClick={() => void run("studio.setTool", { tool: "select" })}>
          <Cursor size={15} weight={view.tool === "select" ? "fill" : "regular"} />
        </ToolButton>
        <ToolButton title="Split tool (B) — click a clip to cut it" on={view.tool === "split"} onClick={() => void run("studio.setTool", { tool: "split" })}>
          <Scissors size={15} weight={view.tool === "split" ? "fill" : "regular"} />
        </ToolButton>
        <span className="tl-sep" />
        <ToolButton title="Split at the playhead (Ctrl+B)" onClick={() => void run("studio.splitClips")}>
          <Scissors size={15} />
        </ToolButton>
        <ToolButton title="Delete the selection (Del)" disabled={selection.length === 0} onClick={() => void run("studio.removeClips")}>
          <Trash size={15} />
        </ToolButton>
        <ToolButton title="Delete left of the playhead (Q)" onClick={() => void run("studio.deleteLeft")}>
          <span className="tl-glyph">⇤</span>
        </ToolButton>
        <ToolButton title="Delete right of the playhead (W)" onClick={() => void run("studio.deleteRight")}>
          <span className="tl-glyph">⇥</span>
        </ToolButton>
        <ToolButton title="Freeze frame (Alt+F)" onClick={() => void run("studio.freezeFrame")}>
          <Snowflake size={15} />
        </ToolButton>
        <ToolButton title="Flip the selection horizontally (Ctrl+Shift+F)" disabled={selection.length === 0} onClick={() => void run("studio.flipClips", { axis: "h" })}>
          <FlipHorizontal size={15} />
        </ToolButton>
        <ToolButton title="Rotate the selection 90° (R)" disabled={selection.length === 0} onClick={() => void run("studio.rotateClips", { degrees: 90 })}>
          <ArrowsClockwise size={15} />
        </ToolButton>
        <ToolButton title="Add a marker (M)" onClick={() => void run("studio.addMarker")}>
          <BookmarkSimple size={15} />
        </ToolButton>
        <ToolButton title="Add a text clip at the playhead (Ctrl+T)" onClick={() => void run("studio.addTextClip")}>
          <TextT size={15} />
        </ToolButton>
        <span className="tl-sep" />
        <ToolButton title="Main track magnet (P) — the main track closes its gaps" on={doc.settings.magnet} onClick={() => void run("studio.setSettings", { patch: { magnet: !doc.settings.magnet } })}>
          <Magnet size={15} weight={doc.settings.magnet ? "fill" : "regular"} />
        </ToolButton>
        <ToolButton title="Auto snapping (N)" on={doc.settings.snapping} onClick={() => void run("studio.setSettings", { patch: { snapping: !doc.settings.snapping } })}>
          <ArrowsOutLineHorizontal size={15} weight={doc.settings.snapping ? "fill" : "regular"} />
        </ToolButton>
        <ToolButton title="Linkage (~) — a video and its detached audio move together" on={doc.settings.linkage} onClick={() => void run("studio.setSettings", { patch: { linkage: !doc.settings.linkage } })}>
          <LinkSimple size={15} weight={doc.settings.linkage ? "fill" : "regular"} />
        </ToolButton>
        <ToolButton title="Preview axis (S) — hovering the timeline previews that frame" on={doc.settings.previewAxis} onClick={() => void run("studio.setSettings", { patch: { previewAxis: !doc.settings.previewAxis } })}>
          <Eye size={15} weight={doc.settings.previewAxis ? "fill" : "regular"} />
        </ToolButton>
        <span className="grow" />
        {/* 2026-09-17: the transport buttons and the time readout left the toolbar (the player's bar has them; Space plays) */}
        <ToolButton title="Zoom out (Ctrl+−)" onClick={() => void run("studio.zoom", { factor: 1 / 1.5 })}>
          <MagnifyingGlassMinus size={15} />
        </ToolButton>
        <input type="range" className="tl-zoom" min={Math.log(MIN_PX_PER_SEC)} max={Math.log(MAX_PX_PER_SEC)} step={0.01} value={Math.log(pxPerSec)} onChange={(e) => useTimeline.getState().setView({ pxPerSec: Math.exp(Number(e.target.value)) })} title="Zoom" />
        <ToolButton title="Zoom in (Ctrl+=)" onClick={() => void run("studio.zoom", { factor: 1.5 })}>
          <MagnifyingGlassPlus size={15} />
        </ToolButton>
        <ToolButton title="Fit the whole timeline (Shift+Z)" onClick={() => void run("studio.zoomFit")}>
          <span className="tl-glyph">⤢</span>
        </ToolButton>
        {variant === "studio" && (
          <>
            <span className="tl-sep" />
            <ExportButton active={doc} />
            <LayoutButton />
          </>
        )}
      </div>

      <div className="tl-body">
        <div
          className="tl-headers"
          style={{ width: HEADER_W }}
          onWheel={(e) => {
            // 2026-09-13: a wheel over the track headers scrolls the tracks (headers + lanes) vertically
            const el = lanesRef.current;
            if (!el) return;
            el.scrollTop += e.deltaY;
            e.preventDefault();
          }}
        >
          <div className="tl-ruler-corner" title="Hover a track header for + (a track above or below it)" />
          <div className="tl-track-heads" ref={headsRef} style={{ paddingTop: padTop + (captions && captions.length ? CAPTIONS_H : 0) }}>
            {doc.tracks.map((t, i) => (
              <TrackHeader key={t.id} track={t} height={laneH(t)} index={i} boundary={doc.tracks.findIndex((x) => x.main)} count={doc.tracks.length} />
            ))}
          </div>
        </div>
        <div
          className={`tl-lanes${poolDrop ? " pool-drop" : ""}`}
          ref={lanesRef}
          onWheel={onWheel}
          onPointerMove={onLaneMove}
          onPointerUp={onLaneUp}
          onPointerCancel={onLaneUp}
          onPointerLeave={() => {
            glowPlayhead(null);
            useTimeline.getState().setTransport({ hoverSec: null });
          }}
          onScroll={(e) => {
            if (headsRef.current) headsRef.current.scrollTop = e.currentTarget.scrollTop; // the headers follow the lanes' vertical scroll
          }}
        >
          <div className="tl-content" style={{ width: contentW }}>
            <div
              className="tl-ruler"
              onPointerDown={beginScrub}
              onContextMenu={(e) => {
                e.preventDefault();
                const at = secAt(e.clientX);
                useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items: [{ label: "Add a marker here", run: () => void run("studio.addMarker", { sec: at }) }, { label: "In point here (I)", run: () => void run("studio.setInOut", { inSec: at }) }, { label: "Out point here (O)", run: () => void run("studio.setInOut", { outSec: at }) }, { label: "Clear In / Out", run: () => void run("studio.setInOut", { inSec: null, outSec: null }) }] });
              }}
            >
              {doc.inSec !== undefined && doc.outSec !== undefined && <div className="tl-inout" style={{ left: doc.inSec * pxPerSec, width: (doc.outSec - doc.inSec) * pxPerSec }} />}
              {tickEls.map((t, i) => (
                <div key={i} className={`tl-tick ${t.label ? "major" : ""}`} style={{ left: t.x }}>
                  {t.label && <span>{t.label}</span>}
                </div>
              ))}
              {doc.markers.map((m) => (
                <div
                  key={m.id}
                  className="tl-marker"
                  style={{ left: m.sec * pxPerSec, background: m.color }}
                  title={m.label ?? fmtTime(m.sec)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    seekTo(m.sec);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    useApp.getState().openCtxMenu({
                      x: e.clientX,
                      y: e.clientY,
                      items: [
                        { label: "Rename…", run: () => void promptDialog({ title: "Marker label", value: m.label ?? "" }).then((label) => label !== null && void run("studio.setMarker", { markerId: m.id, patch: { label } })) },
                        { label: "Remove marker", danger: true, run: () => void run("studio.removeMarker", { markerId: m.id }) },
                      ],
                    });
                  }}
                />
              ))}
            </div>
            <div className="tl-tracks" style={{ paddingTop: padTop }}>
            {captions && captions.length > 0 && (
              <div className="tl-lane captions" ref={captionsRef} style={{ height: CAPTIONS_H }} title="the card's words — the spoken one lights; click a word to go there">
                {captions.map((w, i) => {
                  const width = Math.max(3, (w.end - w.start) * pxPerSec - 1);
                  return (
                    <button key={i} className="tl-word" style={{ left: w.start * pxPerSec, width }} title={`${w.text} · ${fmtTime(w.start)} → ${fmtTime(w.end)}`} onClick={() => seekTo(w.start, doc.id)}>
                      {width > 22 && <span className="ell">{w.text}</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {dragClip && drag?.kind === "move" && drag.newTrack?.kind === "video" && (
              <div className="tl-lane video ghost-new" style={{ height: LANE_H.video }} title="a new video track">
                <MovePreview clip={dragClip} left={Math.max(0, dragClip.startSec + drag.dx) * pxPerSec} width={Math.max(6, clipDuration(dragClip) * pxPerSec)} />
              </div>
            )}
            {doc.tracks.map((t) => (
              <div key={t.id} className={`tl-lane ${t.kind} ${t.main ? "main" : ""} ${t.locked ? "locked" : ""} ${t.hidden ? "hidden" : ""}`} data-track={t.id} style={{ height: laneH(t) }} onPointerDown={(e) => { if (e.button === 0 && e.target === e.currentTarget) { void run("studio.deselect"); seekTo(secAt(e.clientX), doc.id); } }}>
                {dragClip && drag?.kind === "move" && !drag.newTrack && drag.trackId === t.id && <MovePreview clip={dragClip} left={Math.max(0, dragClip.startSec + drag.dx) * pxPerSec} width={Math.max(6, clipDuration(dragClip) * pxPerSec)} />}
                {t.clips.map((c) => {
                  const d = drag;
                  let start = c.startSec;
                  let dur = clipDuration(c);
                  let ghostTrack: string | null = null;
                  if (d?.kind === "move" && (d.clipId === c.id || (c.groupId && c.groupId === t.clips.find((x) => x.id === d.clipId)?.groupId))) {
                    start = Math.max(0, c.startSec + d.dx);
                    ghostTrack = d.trackId !== t.id ? d.trackId : null;
                  }
                  if (d?.kind === "trim" && d.clipId === c.id) {
                    if (d.edge === "in") {
                      start = c.startSec + d.dSec;
                      dur = Math.max(0.05, dur - d.dSec);
                    } else dur = Math.max(0.05, dur + d.dSec);
                  }
                  return (
                    <ClipBox
                      key={c.id}
                      clip={c}
                      track={t}
                      left={start * pxPerSec}
                      width={Math.max(6, dur * pxPerSec)}
                      selected={selection.includes(c.id)}
                      dragging={d?.kind === "move" && d.clipId === c.id}
                      ghostTrack={ghostTrack}
                      onPointerDown={(e) => beginMove(e, c, t)}
                      onTrim={(e, edge) => beginTrim(e, c, t, edge)}
                      onContextMenu={(e) => clipMenu(e, c, t)}
                      onDoubleClick={c.kind === "compound" ? () => openCompound(c.id) : undefined}
                    />
                  );
                })}
              </div>
            ))}
            </div>
            {drag && drag.kind !== "scrub" && drag.snapped !== null && <div className="tl-snapline" style={{ left: drag.snapped * pxPerSec }} />}
            {poolDrop && (
              <>
                <div className="tl-snapline pool" style={{ left: poolDrop.sec * pxPerSec }} />
                <div className={`tl-drop-line ${poolDrop.kind}`} style={{ top: poolDrop.y + RULER_H + padTop }} title={`a new ${poolDrop.kind} track here, from ${fmtTime(poolDrop.sec)}`} />
                {poolDrop.preview && (
                  <div
                    className="tl-drop-preview"
                    style={{ left: poolDrop.sec * pxPerSec, width: Math.max(6, poolDrop.preview.durationSec * pxPerSec), top: poolDrop.y + RULER_H + padTop - 22, backgroundImage: poolDrop.preview.posterUrl ? `url("${poolDrop.preview.posterUrl}")` : undefined }}
                  />
                )}
              </>
            )}
            {dragClip && drag?.kind === "move" && drag.newTrack?.kind === "audio" && (
              <div className="tl-lane audio ghost-new" style={{ height: LANE_H.audio }} title="a new audio track">
                <MovePreview clip={dragClip} left={Math.max(0, dragClip.startSec + drag.dx) * pxPerSec} width={Math.max(6, clipDuration(dragClip) * pxPerSec)} />
              </div>
            )}
            <div className="tl-playhead" ref={playheadRef} style={{ left: playheadNow() * pxPerSec }}>
              <div
                className="tl-playhead-grip"
                title="Drag to scrub"
                onPointerDown={beginScrub}
              />
            </div>
            {doc.settings.previewAxis && hoverSec !== null && <div className="tl-hoverline" style={{ left: hoverSec * pxPerSec }} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function ToolButton({ title, on, disabled, onClick, children }: { title: string; on?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`icon-btn ico-btn tl-tool ${on ? "on" : ""}`} title={title} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function TrackHeader({ track, height, index, boundary, count }: { track: Track; height: number; index: number; boundary: number; count: number }) {
  const patch = (p: { muted?: boolean; hidden?: boolean; locked?: boolean; height?: number }) => void run("studio.setTrack", { trackId: track.id, patch: p });
  // 2026-09-13: double-click the header to rename it in place (Enter commits, Esc cancels)
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(track.name);
  const commitName = () => {
    setRenaming(false);
    const name = draft.trim();
    if (name && name !== track.name) patch({ name } as never);
  };
  // hover → "+" adds a track RIGHT HERE (a video track above / below in the video zone, an audio track above / below in the audio zone)
  const addHere = (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = track.kind === "audio";
    const top = audio ? Math.max(index, boundary + 1) : index;
    const bottom = audio ? index + 1 : Math.min(index + 1, boundary === -1 ? count : boundary);
    const kind = audio ? "audio" : "video";
    useApp.getState().openCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: `${audio ? "Audio" : "Video"} track above this one`, run: () => void run("studio.addTrack", { kind, index: top }) },
        { label: `${audio ? "Audio" : "Video"} track below this one`, run: () => void run("studio.addTrack", { kind, index: bottom }) },
      ],
    });
  };
  // drag the name onto another header to reorder (a pointer drag; the main track stays put); ONE studio.moveTrack on release
  const clearMark = () => document.querySelectorAll<HTMLElement>(".tl-track-head.drop-above, .tl-track-head.drop-below").forEach((el) => el.classList.remove("drop-above", "drop-below"));
  const headUnder = (x: number, y: number) => {
    const head = document.elementFromPoint(x, y)?.closest<HTMLElement>(".tl-track-head");
    if (!head) return null;
    const r = head.getBoundingClientRect();
    return { head, hovered: Number(head.dataset.index), below: y > r.top + r.height / 2 };
  };
  const startReorder = (e: ReactPointerEvent) => {
    if (track.main || renaming) return;
    startPointerDrag(e, {
      label: track.name,
      onMove: (m) => {
        clearMark();
        const h = headUnder(m.clientX, m.clientY);
        if (h && h.hovered !== index) h.head.classList.add(h.below ? "drop-below" : "drop-above");
      },
      onDrop: (m) => {
        clearMark();
        const h = headUnder(m.clientX, m.clientY);
        if (!h || !Number.isInteger(h.hovered)) return;
        const target = h.hovered + (h.below ? 1 : 0); // the slot in the full list
        const toIndex = target > index ? target - 1 : target; // the op inserts among the OTHER tracks
        if (toIndex !== index) void run("studio.moveTrack", { trackId: track.id, toIndex });
      },
      onEnd: clearMark,
    });
  };
  // drag the bottom edge to change the height: the header and its lane follow live, ONE studio.setTrack on release
  const startResize = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const head = el.parentElement as HTMLElement;
    const lane = document.querySelector<HTMLElement>(`.tl-lane[data-track="${track.id}"]`);
    const y0 = e.clientY;
    let h = height;
    const move = (m: PointerEvent) => {
      h = Math.round(Math.max(TRACK_MIN_H, Math.min(TRACK_MAX_H, height + (m.clientY - y0))));
      head.style.height = `${h}px`;
      if (lane) lane.style.height = `${h}px`;
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      if (h !== height) patch({ height: h });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  return (
    <div
      className={`tl-track-head ${track.kind} ${track.main ? "main" : ""}`}
      style={{ height }}
      data-index={index}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button, input")) return;
        setDraft(track.name);
        setRenaming(true);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        useApp.getState().openCtxMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            { label: "Rename…", run: () => { setDraft(track.name); setRenaming(true); } },
            { label: "Move up", run: () => { if (index > 0) void run("studio.moveTrack", { trackId: track.id, toIndex: index - 1 }); } },
            { label: "Move down", run: () => void run("studio.moveTrack", { trackId: track.id, toIndex: index + 1 }) },
            { label: "Reset height", run: () => patch({ height: LANE_H[track.kind] }) },
            ...(track.main ? [] : [{ label: "Remove track", danger: true, run: () => void run("studio.removeTrack", { trackId: track.id }) }]),
          ],
        });
      }}
    >
      {renaming ? (
        <input
          className="meta-input tl-track-rename"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitName}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commitName();
            if (e.key === "Escape") setRenaming(false);
          }}
        />
      ) : (
        <span className="tl-track-name ell" title={`${track.name} — double-click to rename · drag onto another track to reorder`} onPointerDown={startReorder}>
          {track.name}
          {track.main && <em> · main</em>}
        </span>
      )}
      <button className="icon-btn tl-track-add" title="Add a track here" onClick={addHere}>
        <Plus size={11} />
      </button>
      <span className="tl-track-btns">
        {track.kind !== "audio" && (
          <button className="icon-btn" title={track.hidden ? "Show track" : "Hide track"} onClick={() => patch({ hidden: !track.hidden })}>
            {track.hidden ? <EyeSlash size={12} /> : <Eye size={12} />}
          </button>
        )}
        {track.kind !== "text" && (
          <button className="icon-btn" title={track.muted ? "Unmute track" : "Mute track"} onClick={() => patch({ muted: !track.muted })}>
            {track.muted ? <SpeakerSimpleSlash size={12} /> : <SpeakerSimpleHigh size={12} />}
          </button>
        )}
        <button className="icon-btn" title={track.locked ? "Unlock track" : "Lock track"} onClick={() => patch({ locked: !track.locked })}>
          {track.locked ? <Lock size={12} weight="fill" /> : <LockOpen size={12} />}
        </button>
      </span>
      <span className="tl-track-resize" title="Drag to change the track height" onPointerDown={startResize} />
    </div>
  );
}

/** the audio waveform of an audio clip (its source window, scaled to the clip) — the persisted peaks; the timeline may decode in the page once (the job stores it) */
function ClipWave({ clip, width }: { clip: Clip; width: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const owner = `studio.clipWave:${useId()}`; // one owner per mounted tile (the strip and the Studio may show one clip at once)
  const peaks = usePeaks(clip.handle ?? null, { owner, durationSec: clip.sourceDurationSec ?? 0, allowInPageDecode: true });
  useEffect(() => {
    const c = ref.current;
    if (!c || !peaks || peaks.length === 0) return;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(4, c.clientHeight || c.parentElement?.clientHeight || 24);
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const total = Math.max(clip.sourceDurationSec ?? clip.outSec, 0.001);
    const n = peaks.length;
    const i0 = Math.max(0, Math.floor((clip.inSec / total) * n));
    const i1 = Math.min(n, Math.max(i0 + 1, Math.ceil((clip.outSec / total) * n)));
    ctx.clearRect(0, 0, w, h);
    // 2026-09-17: mirrored bars in the clip's own colour (the CSS `color`), never thinner than 2 px — a flat line reads as a dotted centre line
    const color = getComputedStyle(c).color || getComputedStyle(c).getPropertyValue("--wave").trim();
    ctx.fillStyle = color;
    if (isFlatPeaks(peaks)) {
      ctx.globalAlpha = 0.45;
      for (let x = 0; x < w; x += 4) ctx.fillRect(x, h / 2 - 0.5, 2, 1);
      return;
    }
    const step = w > 1200 ? 2 : 1;
    for (let x = 0; x < w; x += step) {
      const a = i0 + Math.floor((x / w) * (i1 - i0));
      const b = Math.max(a + 1, i0 + Math.floor(((x + step) / w) * (i1 - i0)));
      let v = 0;
      for (let i = a; i < b && i < n; i++) v = Math.max(v, peaks[i]);
      const bh = Math.max(2, v * (h - 2));
      ctx.fillRect(x, (h - bh) / 2, Math.max(1, step - (step > 1 ? 1 : 0)), bh);
    }
  }, [peaks, width, clip.inSec, clip.outSec, clip.sourceDurationSec]);
  return <canvas ref={ref} className="tl-wave" />;
}

/** the dragged clip on its destination lane, at lower opacity (2026-09-13) */
function MovePreview({ clip, left, width }: { clip: Clip; left: number; width: number }) {
  const poster = useClipPicture(clip);
  return <div className={`tl-clip preview ${clip.kind}`} style={{ left, width, backgroundImage: poster ? `url("${poster}")` : undefined }} />;
}

/** a clip's picture: its poster, or - an image clip without one (2026-09-18) - the image itself */
function useClipPicture(clip: Clip): string | null {
  const poster = usePosterUrl(clip.kind === "video" || clip.kind === "image" || clip.kind === "compound" ? clip.posterKey : undefined);
  const self = useMediaUrl(clip.kind === "image" && !clip.posterKey ? (clip.handle ?? null) : null);
  return poster ?? self;
}

function ClipBox({ clip, track, left, width, selected, dragging, ghostTrack, onPointerDown, onTrim, onContextMenu, onDoubleClick }: { clip: Clip; track: Track; left: number; width: number; selected: boolean; dragging: boolean; ghostTrack: string | null; onPointerDown: (e: ReactPointerEvent) => void; onTrim: (e: ReactPointerEvent, edge: "in" | "out") => void; onContextMenu: (e: React.MouseEvent) => void; onDoubleClick?: () => void }) {
  const poster = useClipPicture(clip);
  const dur = clipDuration(clip);
  return (
    <div
      className={`tl-clip ${clip.kind} ${selected ? "on" : ""} ${dragging ? "dragging" : ""} ${clip.enabled ? "" : "off"} ${ghostTrack ? "ghost" : ""} ${track.locked ? "locked" : ""}`}
      style={{ left, width, backgroundImage: poster ? `url("${poster}")` : undefined }}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onDoubleClick={onDoubleClick}
      title={`${clip.name} · ${fmtTime(clip.startSec)} → ${fmtTime(clipEnd(clip))} (${dur.toFixed(2)} s${clip.speed !== 1 ? `, ${clip.speed}×` : ""})${clip.kind === "compound" ? " — double-click to open it as its own composition" : ""}`}
    >
      <span className="tl-clip-handle in" onPointerDown={(e) => onTrim(e, "in")} />
      {(clip.kind === "audio" || clip.kind === "video") && <ClipWave clip={clip} width={width} />}
      {clip.linkedSequenceId && <span className="tl-clip-link" title="linked to a canvas sequence — edits there show here">⟲</span>}
      <span className="tl-clip-label ell">
        {clip.kind === "text" ? clip.text?.content ?? "Text" : clip.kind === "compound" ? `▣ ${clip.name} · ${clip.compound?.tracks.reduce((n, t) => n + t.clips.length, 0) ?? 0} clips` : clip.name}
        {clip.speed !== 1 && <em> {clip.speed}×</em>}
        {clip.muted && clip.kind !== "text" && <em> 🔇</em>}
        {clip.linkId && <em> ⛓</em>}
        {clip.groupId && <em> ▣</em>}
      </span>
      {clip.keyframes.map((k) => (
        <span key={k.id} className="tl-key" style={{ left: `${(k.atSec / Math.max(dur, 0.001)) * 100}%` }} title={`keyframe at ${fmtTime(k.atSec)}`} />
      ))}
      <span className="tl-clip-handle out" onPointerDown={(e) => onTrim(e, "out")} />
    </div>
  );
}
