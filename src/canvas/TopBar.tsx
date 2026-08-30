/**
 * Top bar: the project chip and the tab strip. Since Phase 7 the tabs come
 * from the kernel's tab registry (core tabs + plugin contributions): the
 * project-scoped group first, the global group after the spacer, each sorted
 * by `order`. Icons are lucide NAMES the manifest gives; this map resolves them.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import { Activity, BookMarked, BookOpen, Box, Clapperboard, Cloud, FileText, FolderOpen, Layers, LibraryBig, Palette, Puzzle, Settings, Sparkles, SquareTerminal, Wand2, Workflow } from "lucide-react";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { run } from "../commands/ui";
import { listTabs, subscribeUi, type TabContribution } from "../kernel/registry/ui";

const ICONS: Record<string, ComponentType<{ size?: number }>> = { Activity, BookMarked, BookOpen, Box, Clapperboard, Cloud, FileText, FolderOpen, Layers, LibraryBig, Palette, Puzzle, Settings, Sparkles, SquareTerminal, Wand2, Workflow };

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

function TabButton({ tab, active }: { tab: TabContribution; active: boolean }) {
  const Icon = tab.icon ? (ICONS[tab.icon] ?? Puzzle) : undefined; // an unknown lucide name gets the puzzle piece (Phase 8: third-party tabs)
  return (
    <button className={active ? "on" : ""} title={tab.iconOnly ? tab.title : undefined} onClick={() => void run("view.set", { view: tab.id })}>
      {Icon && <Icon size={tab.iconOnly ? 13 : 12} />}
      {!tab.iconOnly && <> {tab.title}</>}
    </button>
  );
}

export function TopBar() {
  const view = useApp((s) => s.view);
  const tabs = useSyncExternalStore(subscribeUi, listTabs, listTabs);
  const project = tabs.filter((t) => t.scope === "project");
  const global = tabs.filter((t) => t.scope === "global");

  return (
    <div className="topbar">
      <ProjectChip />
      <span className="view-switch">
        {project.map((t) => (
          <TabButton key={t.id} tab={t} active={view === t.id} />
        ))}
      </span>
      <span className="grow" />
      <span className="view-switch global">
        {global.map((t) => (
          <TabButton key={t.id} tab={t} active={view === t.id} />
        ))}
      </span>
    </div>
  );
}
