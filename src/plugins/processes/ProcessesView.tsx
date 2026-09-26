/**
 * The Processes tab (Phase 4, P4.6): what the kernel is doing right now.
 *   • active runs — label · kind · card link · status (stalled = yellow, not a
 *     status; a queued run in a lane adds "· N ahead") · waited · elapsed ·
 *     progress note · Cancel
 *   • recently finished runs (the registry's ring)
 *   • pressure: queue slots, ingest depth, the busy counter, terminal lines
 *   • the ONE shared engine chip, and the tail of the action log
 * Renders fine with zero runs. The registry is read through one cached
 * snapshot (useSyncExternalStore) invalidated by run.* events and, while
 * something is active, by a 1 s tick (elapsed times, stall detection); every
 * mutation goes through the bus (`run(...)`). Since Phase 7 this is a core
 * PLUGIN (src/plugins/processes/): the tab is a contribution, and the run.*
 * subscription below is made by activate() through ctx.events (disposed on
 * deactivate) — the proof that contributions work.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/csr/CircleNotch";
import { ClockIcon } from "@phosphor-icons/react/dist/csr/Clock";
import { CrosshairIcon } from "@phosphor-icons/react/dist/csr/Crosshair";
import { PlugsIcon } from "@phosphor-icons/react/dist/csr/Plugs";
import { ProhibitIcon } from "@phosphor-icons/react/dist/csr/Prohibit";
import { WarningIcon } from "@phosphor-icons/react/dist/csr/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/dist/csr/WarningCircle";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import { runRegistry, type RunView } from "../../kernel/runs/runRegistry";
import { commandBus } from "../../kernel/commands/bus";
import { queueStats } from "../gen-kit/jobQueue";
import { ingestStats } from "../../state/controller";
import { useApp } from "../../state/appStore";
import { canvasStore } from "../../state/canvasStore";
import { useTermCounts } from "../terminal/store";
import { run } from "../../commands/ui";
import { EngineChip } from "../gen-kit/EngineChip";
import { mediaService } from "../../kernel/media/mediaService";
import "../../media/mediaWiring";
import { ensureRunVisible, historyTail, historyTailVersion, subscribeHistoryTail } from "./historyTail";
import type { StoredRun } from "../../kernel/services/history";
import { subscribeWorkers, workerRows, workersDisabled, workersVersion } from "../../worker/workersStore";

/* ---- the registry as an external store: one cached snapshot, invalidated by events and the tick ---- */
let version = 0;
let cachedVersion = -1;
let cached = runRegistry.getRuns();
const listeners = new Set<() => void>();
/** Invalidate the cached registry snapshot — activate() subscribes this to run.* through ctx.events. */
export function invalidateRuns(): void {
  version++;
  for (const l of listeners) l();
}
function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function snapshot() {
  if (cachedVersion !== version) {
    cached = runRegistry.getRuns();
    cachedVersion = version;
  }
  return cached;
}
function useRuns() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** A clock that only ticks while it is needed (ms = 0 → no interval). */
function useTick(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ms <= 0) return;
    const id = setInterval(() => {
      setNow(Date.now());
      invalidateRuns(); // elapsed / stalled are derived at read time
    }, ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

const ACTIVE_CAP = 50;
const RECENT_CAP = 30;
const secs = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour12: false });

/** Show the run's card: switch to its canvas first (a run outlives tab switches), then the canvas view, then focus. */
async function showNode(r: RunView): Promise<void> {
  if (!r.nodeId) return;
  if (r.canvasId && r.canvasId !== canvasStore.getState().id) {
    const sw = await run("workspace.switchCanvas", { canvasId: r.canvasId });
    if (!sw.ok) return;
  }
  const v = await run("view.set", { view: "canvas" });
  if (!v.ok) return;
  useApp.getState().setPendingFocus({ key: "id", value: r.nodeId });
}

async function cancelRun(runId: string): Promise<void> {
  const r = await run("run.cancel", { runId });
  if (r.ok) useApp.getState().toast("Run cancelled");
}

function HeaderRow() {
  return (
    <div className="proc-row proc-header">
      <span>run</span><span>kind</span><span /><span>status</span><span>waited</span><span>elapsed</span><span>progress</span><span />
    </div>
  );
}

/** the glyph a status pill wears (FP2-1b): the running ring spins, the terminal states are filled */
const STATUS_GLYPH: Record<string, Icon> = {
  queued: ClockIcon,
  running: CircleNotchIcon,
  done: CheckCircleIcon,
  failed: WarningCircleIcon,
  cancelled: ProhibitIcon,
  interrupted: PlugsIcon,
  stalled: WarningIcon,
};

function StatusGlyph({ status }: { status: string }) {
  const Glyph = STATUS_GLYPH[status];
  if (!Glyph) return null;
  return <Glyph size={11} weight={status === "done" || status === "failed" || status === "stalled" ? "fill" : "regular"} className={status === "running" ? "ico-spin" : undefined} />;
}

/** the status pill's words: a flag wins over the status; a queued run in a lane says how many runs wait before it ("queued · 1 ahead") */
export function runStatusText(r: Pick<RunView, "status" | "stalled" | "unresponsive" | "ahead">): string {
  if (r.unresponsive) return "unresponsive";
  if (r.stalled) return "stalled";
  if (r.status === "queued" && r.ahead) return `queued · ${r.ahead} ahead`;
  return r.status;
}

function RunRow({ r, now, highlight }: { r: RunView; now: number; highlight?: boolean }) {
  const waited = r.startedAt !== undefined ? r.startedAt - r.createdAt : now - r.createdAt;
  const elapsed = r.startedAt !== undefined ? (r.endedAt ?? now) - r.startedAt : 0;
  // unresponsive (the worker supervisor's heartbeat verdict, a stored flag)
  // wears the stalled badge — same meaning, a different witness
  const statusClass = r.stalled || r.unresponsive ? "stalled" : r.status;
  const progress = r.progress?.pct !== undefined ? `${Math.round(r.progress.pct)}% ${r.progress.note ?? ""}` : (r.progress?.note ?? "");
  return (
    <div className={`proc-row ${statusClass}${highlight ? " reveal" : ""}`} title={r.error ? `${r.error.code}: ${r.error.message}` : r.runId}>
      <span className="proc-label ell">{r.label}</span>
      <span className="proc-kind" title={r.pluginId ? `plugin ${r.pluginId}` : "core"}>{r.kind}</span>
      {r.nodeId ? (
        <button className="chip-btn ico-btn" title="Show this card on the canvas" onClick={() => void showNode(r)}>
          <CrosshairIcon size={11} /> card
        </button>
      ) : (
        <span />
      )}
      <span className={`proc-status ${statusClass}`}>
        <StatusGlyph status={statusClass} />
        {runStatusText(r)}
      </span>
      <span className="proc-ms" title="waited for a slot">{secs(waited)}</span>
      <span className="proc-ms" title="running time">{r.startedAt !== undefined ? secs(elapsed) : "—"}</span>
      <span className="proc-note ell">{r.error ? r.error.message : progress}</span>
      {r.cancellable ? (
        <button className="chip-btn ico-btn" title="Cancel this run" onClick={() => void cancelRun(r.runId)}>
          <XCircleIcon size={11} /> Cancel
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

/* ---- Phase 11: the OS-worker process table (pid, state, CPU, RSS, Kill) ---- */

function WorkersSection() {
  useSyncExternalStore(subscribeWorkers, workersVersion, workersVersion);
  const rowsList = workerRows();
  const disabled = workersDisabled();
  const mbOf = (b?: number) => (b === undefined ? "—" : `${(b / (1024 * 1024)).toFixed(0)} MB`);
  return (
    <div className="proc-section">
      <div className="proc-head">
        <span className="proc-title">Workers</span>
        <em>{rowsList.length}</em>
      </div>
      {rowsList.length === 0 ? (
        <div className="term-empty">
          {disabled
            ? "Workers are disabled (BCV_WORKER_DISABLE) — file hashing runs in the app instead."
            : "OS worker processes appear here (desktop only)."}
        </div>
      ) : (
        <div className="proc-table">
          <div className="wrk-row wrk-header">
            <span>worker</span><span>pid</span><span>state</span><span>cpu</span><span>rss</span><span>restarts</span><span>uptime</span><span />
          </div>
          {rowsList.map((w) => (
            <div key={w.workerId} className="wrk-row" title={w.reason || undefined}>
              <span className="proc-label">
                <span className="ell">{w.workerId}{w.version ? ` v${w.version}` : ""}</span>
                {/* the spec's "kind" column: what this worker answers */}
                <span className="wrk-kinds ell">{w.kinds.length ? w.kinds.join(", ") : "—"}</span>
              </span>
              <span>{w.pid || "—"}</span>
              <span className={`wrk-state ${w.state}`} title={w.reason || undefined}>{w.state}</span>
              <span>{w.cpu === undefined ? "—" : `${w.cpu.toFixed(0)}%`}</span>
              <span>{mbOf(w.rssBytes)}</span>
              <span>{w.restarts}</span>
              <span>{secs(w.uptimeMs)}</span>
              {w.state === "dead" || w.state === "unavailable" ? (
                <span />
              ) : (
                <button className="chip-btn ico-btn" title="Kill the process — the supervisor restarts it fresh (this is a restart button, not a funeral)" onClick={() => void run("worker.kill", { workerId: w.workerId })}>
                  <XCircleIcon size={11} /> Kill
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---- Phase 12: the durable history tail of the OPEN project ---- */

const HISTORY_FILTERS = ["all", "done", "failed", "cancelled", "interrupted"] as const;

/** A stored run rendered through the same row as a live one — the derived
 *  view flags are meaningless at rest, so they render as plain/none. */
const asView = (r: StoredRun): RunView => ({ ...(r as unknown as RunView), nodeIds: r.nodeIds ?? [], settles: false, cancellable: false, stalled: false });

function HistorySection({ now }: { now: number }) {
  useSyncExternalStore(subscribeHistoryTail, historyTailVersion, historyTailVersion);
  const tail = historyTail();
  const [filter, setFilter] = useState<(typeof HISTORY_FILTERS)[number]>("all");
  const [shown, setShown] = useState(50);
  const reveal = useApp((s) => s.pendingRunReveal);

  // run.show: surface the target even when it sits beyond the loaded tail —
  // but a LIVE run is already visible in Active/Recent (highlighted there), so
  // never walk the history store for it. Hold the highlight, clear the stamp.
  useEffect(() => {
    if (!reveal) return;
    let alive = true;
    const ready = runRegistry.getRun(reveal) ? Promise.resolve(true) : ensureRunVisible(reveal);
    void ready.then(() => {
      if (!alive) return;
      window.setTimeout(() => {
        if (useApp.getState().pendingRunReveal === reveal) useApp.getState().setPendingRunReveal(null);
      }, 2500);
    });
    return () => {
      alive = false;
    };
  }, [reveal]);

  const rows = tail.rows.filter((r) => filter === "all" || r.status === filter);
  const visible = rows.slice(0, shown);
  return (
    <div className="proc-section">
      <div className="proc-head">
        <span className="proc-title">History</span>
        <em>{rows.length > visible.length ? `${visible.length} of ${rows.length}` : rows.length}</em>
        <span className="grow" />
        {HISTORY_FILTERS.map((f) => (
          <button key={f} className={`chip-btn ${filter === f ? "on" : ""}`} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>
      {!tail.projectId ? (
        <div className="term-empty">Enter a project to see its run history.</div>
      ) : !tail.loaded ? (
        <div className="term-empty">Loading this project's history…</div>
      ) : visible.length === 0 ? (
        <div className="term-empty">Finished runs from earlier sessions appear here — the newest 200 of this project's saved runs load into this panel (2000 survive restarts).</div>
      ) : (
        <>
          <div className="proc-table">
            <HeaderRow />
            {visible.map((r) => (
              <RunRow key={r.runId} r={asView(r)} now={now} highlight={reveal === r.runId} />
            ))}
          </div>
          {rows.length > shown && (
            <button className="chip-btn" onClick={() => setShown((s) => s + 50)}>
              Show more ({rows.length - shown} older)
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function ProcessesView() {
  const { active, recent } = useRuns();
  const now = useTick(active.length > 0 ? 1000 : 2000); // idle: a slow tick keeps the Media card honest (video slots move without runs)
  const queue = queueStats();
  const ingest = ingestStats();
  const pending = useApp((s) => s.queuePending);
  const reveal = useApp((s) => s.pendingRunReveal); // run.show highlights live rows too
  const termCount = useTermCounts().total; // O(1), at most one re-render per frame
  const actions = useSyncExternalStore(commandBus.actionLog.subscribe, commandBus.actionLog.entries, commandBus.actionLog.entries);
  const media = mediaService.stats(); // re-read on every render (the tick while runs are active, run.* events, store changes)
  const mb = (media.blobBytesEstimate / (1024 * 1024)).toFixed(1);
  const cancellable = active.filter((r) => r.cancellable).length;
  const stalled = active.filter((r) => r.stalled).length;
  const shownActive = active.slice(0, ACTIVE_CAP);
  const shownRecent = recent.slice(0, RECENT_CAP);

  return (
    <div className="processes-view">
      <div className="proc-cards">
        <div className="proc-card">
          <div className="proc-card-title">Engine</div>
          <EngineChip />
        </div>
        <div className="proc-card">
          <div className="proc-card-title">Generation queue</div>
          <div className="proc-big">{queue.running}<small> running</small></div>
          <div className="proc-sub">{queue.queued} waiting for a slot</div>
        </div>
        <div className="proc-card">
          <div className="proc-card-title">Ingest</div>
          <div className="proc-big">{ingest.pending}<small> probes</small></div>
          <div className="proc-sub">running + waiting (not cancellable)</div>
        </div>
        <div className="proc-card">
          <div className="proc-card-title">Busy counter</div>
          <div className="proc-big">{pending}</div>
          <div className="proc-sub">generations + ingests still in flight (the status bar shows this)</div>
        </div>
        <div className="proc-card" title="The media plane (Phase 5): one object URL per clip per session — this number must not move when you switch tabs">
          <div className="proc-card-title">Media</div>
          <div className="proc-big">{media.urls}<small> URLs · {mb} MB</small></div>
          <div className="proc-sub">{media.activeVideoSlots} video slot{media.activeVideoSlots === 1 ? "" : "s"} (peak {media.peakVideoSlots}) · probe cache {media.probeCacheHits} hit / {media.probeCacheMisses} miss · URL cache {media.urlCacheHits} hit / {media.urlCacheMisses} read · {media.foreignUrls} foreign</div>
          <div className="proc-sub" title="The colour pipeline (FP1-3): one WebGL context app-wide; the LUT bake budget is 5 ms (about 10 ms with an HSL range active); bakes are coalesced to one per frame during a drag">grade: {media.gradeContexts} GL context{media.gradeContexts === 1 ? "" : "s"} · bake {media.gradeBakeMs.toFixed(1)} ms · frame {media.gradeFrameMs.toFixed(1)} ms · {media.gradedPosters} graded thumb{media.gradedPosters === 1 ? "" : "s"}</div>
        </div>
        <div className="proc-card">
          <div className="proc-card-title">Terminal</div>
          <div className="proc-big">{termCount}<small> lines</small></div>
          <div className="proc-sub">{actions.length} actions logged</div>
        </div>
      </div>

      <div className="proc-section">
        <div className="proc-head">
          <span className="proc-title">Active runs</span>
          <em>{active.length > ACTIVE_CAP ? `${ACTIVE_CAP} of ${active.length}` : active.length}</em>
          {stalled > 0 && (
            <span className="proc-status stalled">
              <WarningIcon size={11} weight="fill" />
              {stalled} stalled — no signal for 2 min
            </span>
          )}
          <span className="grow" />
          {cancellable > 0 && (
            <button className="chip-btn ico-btn" title="Cancel every queued or running generation" onClick={() => void run("run.cancelAll", {})}>
              <ProhibitIcon size={11} /> Cancel all ({cancellable})
            </button>
          )}
        </div>
        {active.length === 0 ? (
          <div className="term-empty">Nothing is running. Press Run on a generator or drop media onto the canvas.</div>
        ) : (
          <div className="proc-table">
            <HeaderRow />
            {shownActive.map((r) => <RunRow key={r.runId} r={r} now={now} highlight={reveal === r.runId} />)}
            {active.length > ACTIVE_CAP && <div className="term-empty">+{active.length - ACTIVE_CAP} more</div>}
          </div>
        )}
      </div>

      <div className="proc-section">
        <div className="proc-head">
          <span className="proc-title">Recently finished</span>
          <em>{recent.length > RECENT_CAP ? `${RECENT_CAP} of ${recent.length}` : recent.length}</em>
        </div>
        {recent.length === 0 ? (
          <div className="term-empty">Finished runs (the last 100 kept in memory — the History below survives restarts) will be listed here.</div>
        ) : (
          <div className="proc-table">
            <HeaderRow />
            {shownRecent.map((r) => <RunRow key={r.runId} r={r} now={now} highlight={reveal === r.runId} />)}
          </div>
        )}
      </div>

      <WorkersSection />

      <HistorySection now={now} />

      <div className="proc-section">
        <div className="proc-head">
          <span className="proc-title">Last actions</span>
          <em>{actions.length}</em>
        </div>
        {actions.length === 0 ? (
          <div className="term-empty">Commands you run will be listed here.</div>
        ) : (
          <div className="actions-body proc-actions">
            {[...actions].reverse().slice(0, 12).map((e) => (
              <div key={e.id} className={`actions-row ${e.ok ? "" : "err"}`} title={e.error ? `${e.error.code}: ${e.error.message}` : undefined}>
                <span className="term-time">{time(e.ts)}</span>
                <span className={`actions-src src-${e.source}`}>{e.source === "agent" ? "⚡ agent" : e.source}</span>
                <span className="actions-name">{e.name}</span>
                <span className="actions-ms">{e.durationMs} ms</span>
                <span className="actions-ok">{e.ok ? "ok" : e.error?.code ?? "error"}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
