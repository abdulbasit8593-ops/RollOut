/**
 * One tab per canvas. Click switches, double-click renames inline, and the
 * right-click menu (FP3-0) holds Rename / Duplicate / Delete… — the strip
 * itself keeps only the tabs and "+" (the delete and duplicate icons left
 * the bar). The workspace.* commands act on the OPEN canvas by contract, so
 * a menu on another tab switches to it first (the Navigator's precedent).
 * (Ctrl+T, Ctrl+Tab and Ctrl+1..9 do the keyboard versions.)
 */
import { useState } from "react";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { ExportIcon } from "@phosphor-icons/react/dist/csr/Export";
import { FilmStripIcon } from "@phosphor-icons/react/dist/csr/FilmStrip";
import { useApp, type CtxMenuItem } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { displayCanvasName } from "../projects/canvasLabel";
import { run } from "../commands/ui";

export function TabsBar() {
  const canvases = useApp((s) => s.canvases);
  const activeId = useApp((s) => s.activeId);
  const projectName = useProjects((s) => (s.activeId ? s.projects[s.activeId]?.name : null));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const commit = () => {
    if (editingId && draft.trim()) void run("workspace.renameCanvas", { name: draft.trim() });
    setEditingId(null);
  };
  const startRename = (id: string, name: string) => {
    setEditingId(id);
    setDraft(name);
  };
  /** run an action on a canvas: switch to it first when it is not the open one */
  const onCanvas = async (id: string, act: () => void) => {
    if (id !== activeId) {
      const r = await run("workspace.switchCanvas", { canvasId: id });
      if (!r.ok) return;
    }
    act();
  };
  const menuFor = (e: React.MouseEvent, id: string, name: string) => {
    e.preventDefault();
    e.stopPropagation();
    const items: CtxMenuItem[] = [];
    if (id !== activeId) items.push({ label: "Open", run: () => void run("workspace.switchCanvas", { canvasId: id }) });
    items.push(
      { label: "Rename", run: () => void onCanvas(id, () => startRename(id, name)) },
      { label: "Duplicate", run: () => void onCanvas(id, () => void run("workspace.duplicateCanvas", {})) },
      {
        label: "Delete…",
        children: [
          { label: "Move its nodes to the neighbour, then delete", run: () => void onCanvas(id, () => void run("workspace.deleteCanvas", { mode: "safe" })) },
          { label: "Delete with its Library items", danger: true, run: () => void onCanvas(id, () => void run("workspace.deleteCanvas", { mode: "purge" })) },
        ],
      },
    );
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  return (
    <div className="tabsbar">
      <div className="tabs">
        {canvases.map((c) => {
          const label = displayCanvasName(c.name, projectName);
          return (
          <div
            key={c.id}
            className={`tab ${c.id === activeId ? "active" : ""}`}
            onClick={() => void run("workspace.switchCanvas", { canvasId: c.id })}
            onDoubleClick={() => {
              if (c.id !== activeId) return;
              startRename(c.id, label);
            }}
            onContextMenu={(e) => menuFor(e, c.id, label)}
            title={`${c.derivedFrom ? "Drawn from a plan: change the plan to add or remove cards · " : ""}${c.id === activeId ? "Double-click to rename · right-click for more" : label}`}
          >
            {editingId === c.id ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commit();
                  if (e.key === "Escape") setEditingId(null);
                }}
              />
            ) : (
              <>
                {c.derivedFrom ? <FilmStripIcon size={12} className="tab-plan" /> : null}
                {label}
              </>
            )}
          </div>
          );
        })}
        <button className="icon-btn ico-btn tab-new" title="New canvas (Ctrl+T)" onClick={() => void run("workspace.createCanvas")}>
          <PlusIcon size={15} />
        </button>
      </div>
      <button className="panel-btn mini tab-export" title="Export this canvas as a JSON file — drop the file on any canvas to load it back" onClick={() => void run("workspace.exportCanvasJson")}>
        <ExportIcon size={13} /> JSON
      </button>
    </div>
  );
}
