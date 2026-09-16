/**
 * The sequence tabs (2026-09-17, CapCut's "Timeline 01 | Timeline 02 …"
 * row): the strip at the top of the Timeline pane — between the Media pane
 * and the timeline in the default layout — that appears once a sequence
 * exists. Click opens (`studio.openSequence`), double-click renames in place
 * (`studio.renameSequence`), right-click offers Rename / Duplicate / Delete,
 * the + at the end makes a new one with an automatic name
 * (`studio.createSequence`). New tabs line up to the right, one after another.
 */
import { useEffect, useRef, useState } from "react";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { formatDuration } from "../../utils/format";
import { docDuration, type TimelineDoc } from "./timeline/model";

/** "Timeline 01", "Timeline 02", … — the first number no sequence of this list carries (pure) */
export function nextSequenceName(names: readonly string[], prefix = "Timeline"): string {
  const taken = new Set(names.map((n) => n.trim().toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const name = `${prefix} ${String(i).padStart(2, "0")}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return `${prefix} ${Date.now()}`;
}

function Tab({ doc, active }: { doc: TimelineDoc; active: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (draft !== null) ref.current?.select();
  }, [draft !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const name = draft?.trim();
    setDraft(null);
    if (name && name !== doc.name) void run("studio.renameSequence", { sequenceId: doc.id, name });
  };
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    useApp.getState().openCtxMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: "Rename", run: () => setDraft(doc.name) },
        { label: "Duplicate", run: () => void run("studio.duplicateSequence", { sequenceId: doc.id }) },
        { label: "Delete", danger: true, run: () => window.confirm(`Delete "${doc.name}"? The clips themselves are untouched.`) && void run("studio.deleteSequence", { sequenceId: doc.id }) },
      ],
    });
  };
  return (
    <div className={`seq-tab${active ? " on" : ""}`} title={`${doc.name} · ${formatDuration(docDuration(doc))} — double-click to rename, right-click for more`} onClick={() => !active && void run("studio.openSequence", { sequenceId: doc.id })} onDoubleClick={() => setDraft(doc.name)} onContextMenu={menu}>
      {draft === null ? (
        <span className="ell">{doc.name}</span>
      ) : (
        <input
          ref={ref}
          className="seq-tab-edit"
          value={draft}
          autoFocus
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") setDraft(null);
          }}
        />
      )}
    </div>
  );
}

export function SequenceTabs({ docs, activeId, onCreate }: { docs: TimelineDoc[]; activeId: string | null; onCreate: () => void }) {
  if (docs.length === 0) return null;
  return (
    <div className="seq-tabs" role="tablist">
      {docs.map((d) => (
        <Tab key={d.id} doc={d} active={d.id === activeId} />
      ))}
      <button className="seq-tab-add" title="New timeline" onClick={onCreate}>
        <PlusIcon size={12} />
      </button>
    </div>
  );
}
