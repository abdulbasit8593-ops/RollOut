/**
 * One tab per canvas. Click switches, double-click renames inline.
 * The buttons on the right act on the ACTIVE canvas: new / duplicate / delete.
 * (Ctrl+T, Ctrl+Tab and Ctrl+1..9 do the keyboard versions.)
 */
import { useState } from "react";
import { CopyIcon } from "@phosphor-icons/react/dist/csr/Copy";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { TrashSimpleIcon } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { useApp } from "../state/appStore";
import { run } from "../commands/ui";

export function TabsBar() {
  const [delMenu, setDelMenu] = useState(false);
  const canvases = useApp((s) => s.canvases);
  const activeId = useApp((s) => s.activeId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const commit = () => {
    if (editingId && draft.trim()) void run("workspace.renameCanvas", { name: draft.trim() });
    setEditingId(null);
  };

  return (
    <div className="tabsbar">
      <div className="tabs">
        {canvases.map((c) => (
          <div
            key={c.id}
            className={`tab ${c.id === activeId ? "active" : ""}`}
            onClick={() => void run("workspace.switchCanvas", { canvasId: c.id })}
            onDoubleClick={() => {
              if (c.id !== activeId) return;
              setEditingId(c.id);
              setDraft(c.name);
            }}
            title={c.id === activeId ? "Double-click to rename" : c.name}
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
              c.name
            )}
          </div>
        ))}
        <button className="icon-btn ico-btn tab-new" title="New canvas (Ctrl+T)" onClick={() => void run("workspace.createCanvas")}>
          <PlusIcon size={15} />
        </button>
      </div>
      <div className="tab-actions">
        <button className="icon-btn ico-btn" title="Duplicate this canvas" onClick={() => void run("workspace.duplicateCanvas")}>
          <CopyIcon size={15} />
        </button>
        <span className="del-wrap">
        <button className="icon-btn ico-btn danger" title="Delete this canvas" onClick={() => setDelMenu((v) => !v)}>
          <TrashSimpleIcon size={15} />
        </button>
        {delMenu && (
          <div className="del-menu" onMouseLeave={() => setDelMenu(false)}>
            <button
              onClick={() => {
                setDelMenu(false);
                void run("workspace.deleteCanvas", { mode: "safe" });
              }}
            >
              Safe delete — move nodes to the other canvas
            </button>
            <button
              className="danger"
              onClick={() => {
                setDelMenu(false);
                void run("workspace.deleteCanvas", { mode: "purge" });
              }}
            >
              Delete canvas + its library items
            </button>
          </div>
        )}
      </span>
      </div>
    </div>
  );
}
