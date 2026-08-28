/**
 * The project gate: what launches first, every time. Open an existing
 * project or create a new one — name plus category, where only Ai UGC is
 * selectable today; the other eight lanes are visible but locked.
 */
import { useState } from "react";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { useProjects } from "./projectsStore";
import { ENABLED_CATEGORIES, PROJECT_CATEGORIES, type ProjectCategory } from "./types";
import { enterProject } from "../state/controller";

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
  const list = Object.values(projects).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || b.createdAt - a.createdAt);

  const open = (id: string) => {
    useProjects.getState().openProject(id);
    void enterProject(id);
  };

  const create = async () => {
    const id = await useProjects.getState().createProject(name, category);
    if (id) open(id);
  };

  return (
    <div className="gate">
      <div className="gate-box">
        <div className="gate-brand">B-Roll Canvas</div>
        <div className="gate-sub">Everything you make lives inside a project.</div>
        <div className="gate-cols">
          <div className="gate-col">
            <div className="panel-title">Open a project</div>
            <div className="gate-list">
              {list.map((p) => (
                <div key={p.id} className="gate-row" onClick={() => open(p.id)}>
                  <FolderOpen size={15} />
                  <span className="gate-row-main">
                    <span className="ell">{p.name}</span>
                    <em>
                      {p.category} · {relTime(p.lastOpenedAt)}
                    </em>
                  </span>
                  <button
                    className={`gate-del ${armed === p.id ? "armed" : ""}`}
                    title={armed === p.id ? "Click again to delete the project AND its canvases/documents" : "Delete project"}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (armed === p.id) {
                        setArmed(null);
                        void useProjects.getState().deleteProject(p.id);
                      } else {
                        setArmed(p.id);
                        setTimeout(() => setArmed((a) => (a === p.id ? null : a)), 2600);
                      }
                    }}
                  >
                    {armed === p.id ? "Sure?" : <Trash2 size={13} />}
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
                const enabled = ENABLED_CATEGORIES.has(c);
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
            <button className="panel-btn accent gate-create" onClick={() => void create()}>
              <Plus size={14} /> Create project
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
