/**
 * The Terminal's "Actions" chip: the kernel action log (the last 200
 * commands, newest first) with source, duration and outcome, and an Undo
 * button on the most recent undoable entry of the open canvas. Undo is
 * last-in-first-out — the button says so.
 */
import { useSyncExternalStore } from "react";
import { Undo2 } from "lucide-react";
import { commandBus, dispatch } from "../../kernel/commands/bus";
import { useCanvas } from "../../state/canvasStore";

function useActionLog() {
  return useSyncExternalStore(commandBus.actionLog.subscribe, commandBus.actionLog.entries, commandBus.actionLog.entries);
}

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour12: false });
function summary(p: unknown): string {
  try {
    const s = JSON.stringify(p);
    return s === "{}" ? "" : s.slice(0, 120);
  } catch {
    return "";
  }
}

export function ActionsPanel() {
  const entries = useActionLog();
  const canvasId = useCanvas((s) => s.id);
  const pastLen = useCanvas((s) => s.past.length);
  const newest = [...entries].reverse();
  // only an entry whose handler really took a snapshot (bodies snapshot conditionally: an unchanged prompt commit does not)
  const undoable = newest.find((e) => e.ok && e.snapshotted && e.ctx?.canvasId === canvasId);
  const canUndo = !!undoable && pastLen > 0;

  return (
    <div className="actions-body">
      {newest.length === 0 && <div className="term-empty">Commands you run will be listed here.</div>}
      {newest.map((e) => (
        <div
          key={e.id}
          className={`actions-row ${e.ok ? "" : "err"}`}
          title={e.error ? `${e.error.code}: ${e.error.message}${e.error.detail ? `\n${e.error.detail}` : ""}` : summary(e.params)}
        >
          <span className="term-time">{time(e.ts)}</span>
          {/* Phase 10 (M10): agent-dispatched actions get the lightning badge. */}
          <span className={`actions-src src-${e.source}`}>{e.source === "agent" ? "⚡ agent" : e.source}</span>
          <span className="actions-name">{e.name}</span>
          <span className="actions-ms">{e.durationMs} ms</span>
          <span className="actions-ok">{e.ok ? "ok" : e.error?.code ?? "error"}</span>
          {e === undoable && (
            <button
              className="chip-btn"
              disabled={!canUndo}
              title="Undo is last-in-first-out: this reverts the most recent snapshot on this canvas, which may belong to a later action (a drag, a Run…)"
              onClick={() => void dispatch("canvas.undo", {}, { source: "ui" })}
            >
              <Undo2 size={11} /> Undo
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
