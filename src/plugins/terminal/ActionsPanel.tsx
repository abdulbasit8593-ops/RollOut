/**
 * The Terminal's "Actions" chip: the kernel action log (the last 200
 * commands, newest first) with source, duration and outcome, and an Undo
 * button on the most recent undoable entry of the open canvas. Undo is
 * last-in-first-out — the button says so.
 */
import { useState, useSyncExternalStore } from "react";
import { BookmarkPlus, Undo2 } from "lucide-react";
import { commandBus, dispatch } from "../../kernel/commands/bus";
import { useCanvas } from "../../state/canvasStore";

/**
 * Phase 10 (M11): "save the last N actions as a recipe" — an inline form (no
 * window.prompt: unverified in the Tauri webview). recipes.save reads the
 * action log itself; this only asks for a name and how far back to reach.
 */
function SaveRecipeBar() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [count, setCount] = useState(3);
  const [note, setNote] = useState<string | null>(null);
  const save = async () => {
    const r = await dispatch("recipes.save", { name: name.trim(), count }, { source: "ui" });
    if (r.ok) {
      setNote(`Saved "${name.trim()}" (${(r.value as { steps?: number } | undefined)?.steps ?? 0} steps) — replay it with recipes.apply`);
      setOpen(false);
      setName("");
    } else {
      setNote(`${r.error.code}: ${r.error.message}`);
    }
  };
  return (
    <>
      <div className="actions-savebar">
        {!open ? (
          <button
            className="chip-btn"
            title="Save the last N successful actions as a replayable recipe (recipes.apply runs it again)"
            onClick={() => {
              setNote(null);
              setOpen(true);
            }}
          >
            <BookmarkPlus size={11} /> Save recipe…
          </button>
        ) : (
          <>
            <input value={name} placeholder="recipe name" onChange={(e) => setName(e.target.value)} />
            <input
              type="number"
              min={1}
              max={50}
              value={count}
              title="how many recent actions to capture"
              onChange={(e) => setCount(Math.max(1, Math.min(Number(e.target.value) || 1, 50)))}
            />
            <button className="chip-btn" disabled={!name.trim()} onClick={() => void save()}>
              Save
            </button>
            <button className="chip-btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </>
        )}
      </div>
      {note && <div className="actions-save-note">{note}</div>}
    </>
  );
}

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
      <SaveRecipeBar />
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
