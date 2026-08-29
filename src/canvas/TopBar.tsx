/**
 * Top bar: breadcrumb (app name / editable canvas name) + live zoom readout,
 * matching the reference layout.
 */
import { Activity, BookOpen, FileText, FolderOpen, LibraryBig, Settings, Workflow } from "lucide-react";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { run } from "../commands/ui";

function ProjectChip() {
  const project = useProjects((s) => (s.activeId ? s.projects[s.activeId] : undefined));
  if (!project) return null;
  return (
    <button className="project-chip" title="Back to projects (autosaves)" onClick={() => void run("project.leave")}>
      <FolderOpen size={12} />
      <span className="ell">{project.name}</span>
    </button>
  );
}

export function TopBar() {
  const view = useApp((s) => s.view);
  const setView = (view: "canvas" | "library" | "prompts" | "docs" | "settings" | "processes") => void run("view.set", { view });

  return (
    <div className="topbar">
      <ProjectChip />
      <span className="view-switch">
        <button className={view === "docs" ? "on" : ""} onClick={() => setView("docs")}>
          <FileText size={12} /> Documents
        </button>
        <button className={view === "canvas" ? "on" : ""} onClick={() => setView("canvas")}>
          <Workflow size={12} /> Canvas
        </button>
      </span>
      <span className="grow" />
      <span className="view-switch global">
        <button className={view === "prompts" ? "on" : ""} onClick={() => setView("prompts")}>
          <BookOpen size={12} /> Prompts
        </button>
        <button className={view === "library" ? "on" : ""} onClick={() => setView("library")}>
          <LibraryBig size={12} /> Library
        </button>
        <button className={view === "processes" ? "on" : ""} title="Processes — runs, queue, cancel (Phase 4; a tab contribution from Phase 7)" onClick={() => setView("processes")}>
          <Activity size={12} /> Processes
        </button>
        <button className={view === "settings" ? "on" : ""} title="Settings" onClick={() => setView("settings")}>
          <Settings size={13} />
        </button>
      </span>
    </div>
  );
}
