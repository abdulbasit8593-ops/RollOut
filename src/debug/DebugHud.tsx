/**
 * The debug HUD (2026-09-18; redrawn 2026-09-20 as a GAME OVERLAY): a block
 * in the top-left corner OVER everything while it is on (F8, `debug.toggleHud`),
 * in a large monospace font, the values coloured green / amber / red by
 * thresholds — never a coloured background, so a red number stays readable.
 * Five rows: the frame (fps, average, worst, slow frames, busy, long tasks,
 * with a bar graph of the last second's frame times, and the DEV / PROD badge
 * — judge smoothness on PROD), the app (store / hub / saves per second, heap,
 * DOM, media elements), the declared counters per second (every name in
 * perf.ts COUNTERS the row above does not show) and `media q` (the media
 * scheduler's waiting / running jobs right now — 0/0 while idle), the canvas (nodes, edges,
 * zoom, ingest, waveforms, drag), and the SLOWEST things of the last ten
 * seconds — commands with their duration, canvas opens, sequence loads,
 * poster sweeps, LOD flips, long tasks — so a hitch has a name, not just a
 * number. Reading it costs one setState a second; the graph is one canvas
 * draw a second.
 */
import { useEffect, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { useViewport } from "@xyflow/react";
import { BUILD, COUNTERS, perf, type PerfSnapshot } from "./perf";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { ingestStats } from "../state/controller";
import { peaksCacheSize } from "../media/waveform";
import { mediaScheduler } from "../media/mediaWiring";
import { describeMediaQueue, mediaQueueTotals } from "../kernel/media/mediaService";
import { run } from "../commands/ui";
import { keyOf } from "../shortcuts/keymap";

type Tone = "ok" | "warn" | "bad" | "dim";

/** the counters the app row shows by name; the counters row shows every other declared one */
const APP_ROW = new Set<string>(["storeUpdates", "hubEvents", "saves"]);
const COUNTER_ROW = COUNTERS.filter((c) => !APP_ROW.has(c));

/** a value's colour from two thresholds (higher is worse unless `invert`) */
function tone(v: number, warn: number, bad: number, invert = false): Tone {
  if (invert) return v <= bad ? "bad" : v <= warn ? "warn" : "ok";
  return v >= bad ? "bad" : v >= warn ? "warn" : "ok";
}

function Cell({ label, value, t = "dim", title }: { label: string; value: string; t?: Tone; title?: string }) {
  return (
    <span className="hud-cell" title={title}>
      <em>{label}</em>
      <b className={`hud-v ${t}`}>{value}</b>
    </span>
  );
}

/** the media scheduler's queue right now (read once a second, with the snapshot) */
interface MediaQueueView {
  queued: number;
  running: number;
  detail: string;
}
function readMediaQueue(): MediaQueueView {
  const s = mediaScheduler.stats();
  return { ...mediaQueueTotals(s), detail: describeMediaQueue(s) };
}

function Zoom() {
  const { zoom } = useViewport();
  return <Cell label="zoom" value={`${Math.round(zoom * 100)}%`} />;
}

/** the last second's frame times as bars: green under 17 ms, amber under 33, red above; the bar height is the time (50 ms = full) */
function FrameGraph({ frames }: { frames: readonly number[] }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = 180;
    const h = 30;
    if (c.width !== Math.round(w * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const styles = getComputedStyle(c);
    const ok = styles.getPropertyValue("--hud-ok").trim() || "#7ee787";
    const warn = styles.getPropertyValue("--hud-warn").trim() || "#e3b341";
    const bad = styles.getPropertyValue("--danger-2").trim() || "#ff7b72";
    g.fillStyle = styles.getPropertyValue("--border-strong").trim() || "#333";
    g.fillRect(0, h - Math.round((16.7 / 50) * h), w, 1); // the 60 fps line
    const n = frames.length;
    if (n === 0) return;
    const bw = Math.max(1, w / Math.max(n, 60));
    for (let i = 0; i < n; i++) {
      const ms = frames[i];
      const bh = Math.max(1, Math.min(h, (ms / 50) * h));
      g.fillStyle = ms < 17 ? ok : ms < 33 ? warn : bad;
      g.fillRect(i * bw, h - bh, Math.max(1, bw - 0.5), bh);
    }
  }, [frames]);
  return <canvas ref={ref} className="hud-graph" style={{ width: 180, height: 30 }} title="the last second's frames: each bar one frame, its height the frame time (the line is 16.7 ms = 60 fps)" />;
}

export function DebugHud() {
  const on = useApp((s) => s.debugHud);
  const interacting = useApp((s) => s.interacting);
  const onCanvas = useApp((s) => s.view === "canvas");
  const [snap, setSnap] = useState<PerfSnapshot>(perf.snapshot);
  const [counts, setCounts] = useState({ nodes: 0, edges: 0, pending: 0, peaks: 0 });
  const [mq, setMq] = useState<MediaQueueView>(readMediaQueue);
  useEffect(() => {
    if (!on) {
      perf.stop();
      return;
    }
    perf.start();
    const off = perf.subscribe((s) => {
      setSnap(s);
      const cs = canvasStore.getState();
      setCounts({ nodes: cs.nodes.length, edges: cs.edges.length, pending: ingestStats().pending, peaks: peaksCacheSize() });
      setMq(readMediaQueue());
    });
    return () => {
      off();
      perf.stop();
    };
  }, [on]);
  if (!on) return null;
  const ms = (v: number) => `${v.toFixed(1)}ms`;
  const key = keyOf("debug.toggleHud") || "F8";
  return (
    <div className="hud" role="status" aria-label="Debug HUD">
      <div className="hud-row">
        <Cell label="fps" value={String(snap.fps)} t={snap.fps === 0 ? "dim" : tone(snap.fps, 55, 40, true)} title="frames drawn in the last second" />
        <Cell label="frame" value={ms(snap.avgMs)} t={tone(snap.avgMs, 17, 25)} title="average frame time (16.7 ms = 60 fps)" />
        <Cell label="worst" value={ms(snap.maxMs)} t={tone(snap.maxMs, 33, 50)} title="the longest frame of the last second" />
        <Cell label="slow" value={String(snap.slow)} t={tone(snap.slow, 1, 4)} title="frames over 33 ms in the last second — each one a visible hitch" />
        <Cell label="busy" value={ms(snap.busyMs)} t={tone(snap.busyMs, 20, 40)} title="how late a 100 ms heartbeat fired at worst — the main thread's JavaScript / layout / paint. LOW busy with a LOW fps = the GPU / compositor is the bottleneck (big pictures, filters); HIGH busy = JavaScript is (see the slowest row)" />
        <Cell label="long" value={snap.longTasks ? `${snap.longTasks}×${Math.round(snap.longestTaskMs)}ms` : "0"} t={tone(snap.longTasks, 1, 3)} title="main-thread blocks over 50 ms in the last second (count × the longest)" />
        <FrameGraph frames={snap.frames} />
        <Cell label="build" value={BUILD.toUpperCase()} t={BUILD === "prod" ? "ok" : "warn"} title="which bundle this is: DEV = React's development build (much slower, what tauri dev shows), PROD = the release build — judge smoothness on PROD" />
        <button className="hud-close" title={`Hide the debug HUD (${key})`} onClick={() => void run("debug.toggleHud", { open: false })}>
          <XIcon size={12} weight="bold" />
        </button>
      </div>
      <div className="hud-row">
        <Cell label="store/s" value={String(snap.storeUpdates)} t={tone(snap.storeUpdates, 80, 150)} title="store updates in the last second — the canvas store, the Inspector playhead and the Studio timeline (a drag makes ~60; more is a re-render storm)" />
        <Cell label="events/s" value={String(snap.hubEvents)} t={tone(snap.hubEvents, 40, 80)} title="event hub deliveries in the last second" />
        <Cell label="saves" value={String(snap.saves)} t={tone(snap.saves, 1, 2)} title="autosaves in the last second" />
        <Cell label="heap" value={snap.heapMb ? `${Math.round(snap.heapMb)}MB` : "n/a"} t={tone(snap.heapMb, 800, 1500)} title="JS heap in use" />
        <Cell label="dom" value={String(snap.domNodes)} t={tone(snap.domNodes, 4000, 8000)} title="DOM elements on the page" />
        <Cell label="media" value={String(snap.mediaElements)} t={tone(snap.mediaElements, 2, 4)} title="mounted <video> / <audio> elements — each one a decoder" />
      </div>
      <div className="hud-row" title="the declared counters (perf.ts COUNTERS) per second — the numbers the bench's gates read">
        {COUNTER_ROW.map((c) => (
          <Cell key={c} label={c} value={String(snap.counters[c])} t={snap.counters[c] ? "warn" : "dim"} />
        ))}
        <Cell
          label="media q"
          value={`${mq.queued}/${mq.running}`}
          t={mq.queued + mq.running === 0 ? "dim" : tone(mq.queued, 50, 200)}
          title={`the media scheduler right now: waiting / running jobs (0/0 while idle — nothing then asks for a frame). Per lane, waiting/running: ${mq.detail}`}
        />
      </div>
      <div className="hud-row">
        <Cell label="nodes" value={`${counts.nodes} · ${counts.edges}e`} title="cards · edges on the open canvas" />
        {onCanvas && <Zoom />}
        <Cell label="ingest" value={String(counts.pending)} t={counts.pending ? "warn" : "dim"} title="files being probed" />
        <Cell label="peaks" value={String(counts.peaks)} title="waveforms decoded this session" />
        <Cell label="drag" value={interacting ? "yes" : "no"} t={interacting ? "warn" : "dim"} title="an interaction (drag / pan / zoom) is in flight" />
      </div>
      <div className="hud-row hud-slow" title="the slowest things of the last ten seconds: commands (their name and duration), canvas opens, sequence loads, poster sweeps, LOD flips and unattributed long tasks">
        <em>slowest 10s</em>
        {snap.slowest.length === 0 ? (
          <b className="hud-v dim">—</b>
        ) : (
          snap.slowest.map((s, i) => (
            <b key={`${s.label}${i}`} className={`hud-v ${tone(s.ms, 16, 50)}`}>
              {s.label} {Math.round(s.ms)}ms{s.count > 1 ? ` ×${s.count}` : ""}
            </b>
          ))
        )}
      </div>
    </div>
  );
}
