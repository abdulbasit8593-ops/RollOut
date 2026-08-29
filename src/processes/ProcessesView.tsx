/**
 * The Processes tab (Phase 4, P4.6): what the kernel is doing right now.
 *   • active runs — label · kind · node link · status (stalled = yellow, not a
 *     status) · waited · elapsed · progress note · Cancel
 *   • recently finished runs (the registry's ring)
 *   • pressure: queue slots, ingest depth, the busy counter, terminal lines
 *   • the ONE shared engine chip, and the tail of the action log
 * Renders fine with zero runs. Reads the registry on every run.* event and on
 * a 1 s tick (elapsed times, stall detection); every mutation goes through the
 * bus (`run(...)`). Hardcoded in the TopBar now; Phase 7 turns it into a tab
 * contribution — the proof that contributions work.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Ban, Crosshair, XCircle } from "lucide-react";
import { runRegistry, type RunView } from "../kernel/runs/runRegistry";
import { on } from "../kernel/events/hub";
import { commandBus } from "../kernel/commands/bus";
import { queueStats } from "../gen/jobQueue";
import { ingestStats } from "../state/controller";
import { useApp } from "../state/appStore";
import { useTerminal } from "../terminal/terminalStore";
import { run } from "../commands/ui";
import { EngineChip } from "../gen/EngineChip";

function useTick(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** The registry as React state: re-read on every run.* event and on the tick. */
function useRuns(now: number) {
  const [, bump] = useState(0);
  useEffect(() => on("run.*", () => bump((n) => n + 1)), []);
  void now;
  return runRegistry.getRuns();
}

const secs = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour12: false });

function showNode(nodeId: string) {
  useApp.getState().setPendingFocus({ key: "id", value: nodeId });
  void run("view.set", { view: "canvas" });
}

function RunRow({ r, now }: { r: RunView; now: number }) {
  const waited = r.startedAt !== undefined ? r.startedAt - r.createdAt : now - r.createdAt;
  const elapsed = r.startedAt !== undefined ? (r.endedAt ?? now) - r.startedAt : 0;
  const statusClass = r.stalled ? "stalled" : r.status;
  const progress = r.progress?.pct !== undefined ? `${Math.round(r.progress.pct)}% ${r.progress.note ?? ""}` : (r.progress?.note ?? "");
  return (
    <div className={`proc-row ${statusClass}`} title={r.error ? `${r.error.code}: ${r.error.message}` : r.runId}>
      <span className="proc-label ell">{r.label}</span>
      <span className="proc-kind">{r.pluginId ?? r.kind}</span>
      {r.nodeId ? (
        <button className="chip-btn" title="Show this card on the canvas" onClick={() => showNode(r.nodeId!)}>
          <Crosshair size={11} /> card
        </button>
      ) : (
        <span />
      )}
      <span className={`proc-status ${statusClass}`}>{r.stalled ? "stalled" : r.status}</span>
      <span className="proc-ms" title="waited for a slot">{secs(waited)}</span>
      <span className="proc-ms" title="running time">{r.startedAt !== undefined ? secs(elapsed) : "—"}</span>
      <span className="proc-note ell">{r.error ? r.error.message : progress}</span>
      {r.cancellable ? (
        <button className="chip-btn" title="Cancel this run" onClick={() => void run("run.cancel", { runId: r.runId })}>
          <XCircle size={11} /> Cancel
        </button>
      ) : (
        <span />
      )}
    </div>
  );
}

export function ProcessesView() {
  const now = useTick(1000);
  const { active, recent } = useRuns(now);
  const queue = queueStats();
  const ingest = ingestStats();
  const pending = useApp((s) => s.queuePending);
  const termCount = useTerminal((s) => s.entries.length);
  const actions = useSyncExternalStore(commandBus.actionLog.subscribe, commandBus.actionLog.entries, commandBus.actionLog.entries);
  const cancellable = active.filter((r) => r.cancellable).length;
  const stalled = active.filter((r) => r.stalled).length;

  return (
    <div className="processes-view">
      <div className="proc-cards">
        <div className="proc-card">
          <div className="proc-card-title">Engine</div>
          <EngineChip />
        </div>
        <div className="proc-card">
          <div className="proc-card-title">Queue</div>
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
          <div className="proc-sub">what the status bar shows</div>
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
          <em>{active.length}</em>
          {stalled > 0 && <span className="proc-status stalled">{stalled} stalled — no signal for 2 min</span>}
          <span className="grow" />
          {cancellable > 0 && (
            <button className="chip-btn" title="Cancel every queued or running generation" onClick={() => void run("run.cancelAll", {})}>
              <Ban size={11} /> Cancel all ({cancellable})
            </button>
          )}
        </div>
        {active.length === 0 ? (
          <div className="term-empty">Nothing is running. Press Run on a generator or drop media onto the canvas.</div>
        ) : (
          <div className="proc-table">
            <div className="proc-row proc-header">
              <span>run</span><span>kind</span><span /><span>status</span><span>waited</span><span>elapsed</span><span>progress</span><span />
            </div>
            {active.map((r) => <RunRow key={r.runId} r={r} now={now} />)}
          </div>
        )}
      </div>

      <div className="proc-section">
        <div className="proc-head">
          <span className="proc-title">Recently finished</span>
          <em>{recent.length}</em>
        </div>
        {recent.length === 0 ? (
          <div className="term-empty">Finished runs (the last 100) will be listed here.</div>
        ) : (
          <div className="proc-table">
            {recent.slice(0, 30).map((r) => <RunRow key={r.runId} r={r} now={now} />)}
          </div>
        )}
      </div>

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
                <span className={`actions-src src-${e.source}`}>{e.source}</span>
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
