/**
 * The debug HUD (2026-09-18): a thin strip across the very top of the app,
 * always visible while it is on (Ctrl+Shift+D, `debug.toggleHud`), with what
 * a developer needs to see a lag as numbers — the frame rate, the average
 * and the worst frame of the last second, long tasks, how often the canvas
 * store and the event hub fired, autosaves, the JS heap, DOM and media
 * element counts, the zoom, the node / edge counts, the pending ingest
 * work, the waveform cache, and whether an interaction is in flight. Red
 * cells are the ones worth looking at. Reading it costs one setState a
 * second.
 */
import { useEffect, useState } from "react";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { useViewport } from "@xyflow/react";
import { perf, type PerfSnapshot } from "./perf";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { ingestStats } from "../state/controller";
import { peaksCacheSize } from "../media/waveform";
import { run } from "../commands/ui";

function Cell({ label, value, warn, title }: { label: string; value: string; warn?: boolean; title?: string }) {
  return (
    <span className={`hud-cell${warn ? " warn" : ""}`} title={title}>
      <em>{label}</em>
      {value}
    </span>
  );
}

function Zoom() {
  const { zoom } = useViewport();
  return <Cell label="zoom" value={`${Math.round(zoom * 100)}%`} />;
}

export function DebugHud() {
  const on = useApp((s) => s.debugHud);
  const interacting = useApp((s) => s.interacting);
  const onCanvas = useApp((s) => s.view === "canvas");
  const [snap, setSnap] = useState<PerfSnapshot>(perf.snapshot);
  const [counts, setCounts] = useState({ nodes: 0, edges: 0, pending: 0, peaks: 0 });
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
    });
    return () => {
      off();
      perf.stop();
    };
  }, [on]);
  if (!on) return null;
  const ms = (v: number) => `${v.toFixed(1)}ms`;
  return (
    <div className="hud" role="status" aria-label="Debug HUD">
      <Cell label="fps" value={String(snap.fps)} warn={snap.fps > 0 && snap.fps < 45} title="frames drawn in the last second" />
      <Cell label="frame" value={ms(snap.avgMs)} warn={snap.avgMs > 20} title="average frame time (16.7 ms = 60 fps)" />
      <Cell label="worst" value={ms(snap.maxMs)} warn={snap.maxMs > 50} title="the longest frame of the last second" />
      <Cell label="slow" value={String(snap.slow)} warn={snap.slow > 3} title="frames over 33 ms in the last second — each one a visible hitch" />
      <Cell label="long tasks" value={snap.longTasks ? `${snap.longTasks} · ${Math.round(snap.longestTaskMs)}ms` : "0"} warn={snap.longTasks > 0} title="main-thread blocks over 50 ms (PerformanceObserver longtask; some WebViews do not report it)" />
      <Cell label="busy" value={ms(snap.busyMs)} warn={snap.busyMs > 30} title="how late a 100 ms heartbeat fired at worst — the main thread's JS / layout / paint. LOW busy with a LOW fps = the GPU / compositor is the bottleneck (big images, filters); HIGH busy = JavaScript is (look at store/s, events/s, long tasks)" />
      <span className="hud-sep" />
      <Cell label="store/s" value={String(snap.storeUpdates)} warn={snap.storeUpdates > 120} title="canvas store updates in the last second (a drag makes ~60; a hitch here is a re-render storm)" />
      <Cell label="events/s" value={String(snap.hubEvents)} warn={snap.hubEvents > 60} title="event hub deliveries in the last second" />
      <Cell label="saves" value={String(snap.saves)} warn={snap.saves > 1} title="autosaves in the last second" />
      <span className="hud-sep" />
      <Cell label="heap" value={snap.heapMb ? `${Math.round(snap.heapMb)}MB` : "n/a"} warn={snap.heapMb > 1500} title="JS heap in use" />
      <Cell label="dom" value={String(snap.domNodes)} warn={snap.domNodes > 6000} title="DOM elements on the page" />
      <Cell label="media" value={String(snap.mediaElements)} warn={snap.mediaElements > 3} title="mounted <video> / <audio> elements — each one a decoder" />
      <span className="hud-sep" />
      <Cell label="nodes" value={`${counts.nodes} · ${counts.edges}e`} title="cards · edges on the open canvas" />
      {onCanvas && <Zoom />}
      <Cell label="ingest" value={String(counts.pending)} warn={counts.pending > 0} title="files being probed" />
      <Cell label="peaks" value={String(counts.peaks)} title="waveforms decoded this session" />
      <Cell label="drag" value={interacting ? "yes" : "no"} title="an interaction (drag / pan / zoom) is in flight" />
      <span className="grow" />
      <button className="hud-close" title="Hide the debug HUD (Ctrl+Shift+D)" onClick={() => void run("debug.toggleHud", { open: false })}>
        <XIcon size={11} />
      </button>
    </div>
  );
}
