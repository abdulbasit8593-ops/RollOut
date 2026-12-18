/**
 * The project gate: what launches first, every time. Open an existing
 * project or create a new one — name plus category, where only Ai UGC is
 * selectable today; the other eight lanes are visible but locked.
 */
import { useState } from "react";
import { FilmSlateIcon } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { TrashSimpleIcon } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { useProjects } from "./projectsStore";
import { PROJECT_CATEGORIES, type ProjectCategory } from "./types";
import { enabledCategories } from "./categorySource";
import { hasCommand, run } from "../commands/ui";
import { openGateImportDialog } from "./GateImportDialog";

function relTime(t: number): string {
  if (!t) return "never opened";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function ProjectGate() {
  const projects = useProjects((s) => s.projects);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ProjectCategory>("Ai UGC");
  const [armed, setArmed] = useState<string | null>(null);
  const enabledNow = enabledCategories();
  const list = Object.values(projects).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || b.createdAt - a.createdAt);

  const open = (id: string) => void run("project.enter", { projectId: id });

  const create = async () => {
    const r = await run("project.create", { name, category });
    if (r.ok) open((r.value as { projectId: string }).projectId);
  };

  return (
    <div className="gate">
      <div className="gate-box">
        <div className="gate-brand with-glyph">
          <FilmSlateIcon size={22} weight="fill" /> RollOut
        </div>
        <div className="gate-sub">Everything you make lives inside a project.</div>
        <div className="gate-cols">
          <div className="gate-col">
            <div className="panel-title">Open a project</div>
            <div className="gate-list">
              {list.map((p) => (
                <div key={p.id} className="gate-row" onClick={() => open(p.id)}>
                  <FolderOpenIcon size={16} />
                  <span className="gate-row-main">
                    <span className="ell">{p.name}</span>
                    <em>
                      {p.category} · {relTime(p.lastOpenedAt)}
                    </em>
                  </span>
                  <button
                    className={`gate-del ico-btn ${armed === p.id ? "armed" : ""}`}
                    title={armed === p.id ? "Click again to delete the project AND its canvases/documents/sequences" : "Delete project"}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (armed === p.id) {
                        setArmed(null);
                        void run("project.delete", { projectId: p.id });
                      } else {
                        setArmed(p.id);
                        setTimeout(() => setArmed((a) => (a === p.id ? null : a)), 2600);
                      }
                    }}
                  >
                    {armed === p.id ? "Sure?" : <TrashSimpleIcon size={13} />}
                  </button>
                </div>
              ))}
              {list.length === 0 && <div className="lib-note">No projects yet — create your first on the right.</div>}
            </div>
          </div>
          <div className="gate-col">
            <div className="panel-title">New project</div>
            <input
              className="meta-input"
              autoFocus
              placeholder="Project name…"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
            <div className="gate-cats">
              {PROJECT_CATEGORIES.map((c) => {
                const enabled = enabledNow.has(c);
                return (
                  <button
                    key={c}
                    className={`facet-chip ${category === c ? "on" : ""} ${enabled ? "" : "locked"}`}
                    disabled={!enabled}
                    title={enabled ? c : `${c} — coming soon`}
                    onClick={() => setCategory(c)}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
            <button className="panel-btn accent gate-create ico-btn" onClick={() => void create()}>
              <PlusIcon size={14} weight="bold" /> Create project
            </button>
            {hasCommand("plan.importKitProject") && (
              <button className="panel-btn gate-import ico-btn" onClick={() => openGateImportDialog()}>
                <FolderOpenIcon size={14} /> Import kit…
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
