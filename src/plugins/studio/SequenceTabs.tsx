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
import { StackIcon } from "@phosphor-icons/react/dist/csr/Stack";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { CheckIcon } from "@phosphor-icons/react/dist/csr/Check";
import { run } from "../../commands/ui";
import { useApp } from "../../state/appStore";
import { formatDuration } from "../../utils/format";
import { docDuration, type TimelineDoc } from "./timeline/model";
import { useStudio } from "./store";
import { useTimeline } from "./timeline/store";

/** "Timeline 01", "Timeline 02", … — the first number no sequence of this list carries (pure) */
export function nextSequenceName(names: readonly string[], prefix = "Timeline"): string {
  const taken = new Set(names.map((n) => n.trim().toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const name = `${prefix} ${String(i).padStart(2, "0")}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return `${prefix} ${Date.now()}`;
}

/** 2026-09-18: the × on a sequence tab turns into a ✓ in place — a second click deletes; leaving the tab disarms it (no popup) */
export function DeleteTick({ armed, onArm, onConfirm }: { armed: boolean; onArm: () => void; onConfirm: () => void }) {
  return armed ? (
    <button
      className="seq-tab-x armed"
      title="Click again to delete"
      onClick={(e) => {
        e.stopPropagation();
        onConfirm();
      }}
    >
      <CheckIcon size={11} weight="bold" />
    </button>
  ) : (
    <button
      className="seq-tab-x"
      title="Delete this sequence (a ✓ asks once more)"
      onClick={(e) => {
        e.stopPropagation();
        onArm();
      }}
    >
      <XIcon size={10} weight="bold" />
    </button>
  );
}

function Tab({ doc, active }: { doc: TimelineDoc; active: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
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
        ...(doc.sub
          ? [{ label: "Back to the timeline (close this composition)", run: () => void run("studio.closeCompound", { sequenceId: doc.id }) }]
          : [
              { label: "Duplicate", run: () => void run("studio.duplicateSequence", { sequenceId: doc.id }) },
              doc.origin ? { label: "Close this tab", run: () => useStudio.getState().closeSeq(doc.id) } : { label: "Delete", danger: true, run: () => void run("studio.deleteSequence", { sequenceId: doc.id }) },
            ]),
      ],
    });
  };
  return (
    <div onMouseLeave={() => setArmed(false)} className={`seq-tab${active ? " on" : ""}${doc.origin ? " from-canvas" : ""}${doc.sub ? " sub" : ""}`} title={`${doc.name} · ${formatDuration(docDuration(doc))}${doc.sub ? " — a compound clip opened on its own: what you change here changes the clip (and only the clip); the × goes back to its timeline" : doc.origin ? " — made on the canvas (a sequence card or a card's own timeline); edits here show there too" : ""} — double-click to rename, right-click for more`} onClick={() => !active && void run("studio.openSequence", { sequenceId: doc.id })} onDoubleClick={() => setDraft(doc.name)} onContextMenu={menu}>
      {draft === null ? (
        <>
          {doc.sub ? <span className="seq-tab-icon seq-tab-sub-icon">▣</span> : doc.origin && <StackIcon size={11} weight="fill" className="seq-tab-icon" />}
          <span className="ell">{doc.name}</span>
          {doc.sub ? (
            <button
              className="seq-tab-x"
              title="Back to the timeline — this composition closes; its edits are in the compound clip"
              onClick={(e) => {
                e.stopPropagation();
                void run("studio.closeCompound", { sequenceId: doc.id });
              }}
            >
              <XIcon size={10} weight="bold" />
            </button>
          ) : doc.origin ? (
            <button
              className="seq-tab-x"
              title="Close this tab — the sequence card on the canvas keeps its timeline; Media › Subprojects opens it again"
              onClick={(e) => {
                e.stopPropagation();
                useStudio.getState().closeSeq(doc.id);
                if (useTimeline.getState().activeId === doc.id) useTimeline.getState().setActive(null);
              }}
            >
              <XIcon size={10} weight="bold" />
            </button>
          ) : (
            <DeleteTick armed={armed} onArm={() => setArmed(true)} onConfirm={() => void run("studio.deleteSequence", { sequenceId: doc.id })} />
          )}
        </>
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
