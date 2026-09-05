/**
 * Top bar: the project chip and the tab strip. Since Phase 7 the tabs come
 * from the kernel's tab registry (core tabs + plugin contributions): the
 * project-scoped group first, the global group after the spacer, each sorted
 * by `order`. Icons are NAMES the manifest gives; the host's one resolver
 * (src/sidebar/icons.ts) turns them into Phosphor glyphs — regular at rest,
 * filled on the active tab (FP2-1b).
 */
import { useSyncExternalStore } from "react";
import { useApp } from "../state/appStore";
import { useProjects } from "../projects/projectsStore";
import { run } from "../commands/ui";
import { listTabs, subscribeUi, type TabContribution } from "../kernel/registry/ui";
import { resolveIcon } from "../sidebar/icons";

const FolderOpen = resolveIcon("FolderOpen");

function ProjectChip() {
  const project = useProjects((s) => (s.activeId ? s.projects[s.activeId] : undefined));
  if (!project) return null;
  return (
    <button className="project-chip ico-btn" title="Back to projects (autosaves)" onClick={() => void run("project.leave")}>
      <FolderOpen size={13} weight="fill" />
      <span className="ell">{project.name}</span>
    </button>
  );
}

function TabButton({ tab, active }: { tab: TabContribution; active: boolean }) {
  const Icon = tab.icon ? resolveIcon(tab.icon) : undefined; // an unknown name gets the cube (Phase 8: third-party tabs), never a crash
  return (
    <button className={`ico-btn${active ? " on" : ""}`} title={tab.iconOnly ? tab.title : undefined} onClick={() => void run("view.set", { view: tab.id })}>
      {Icon && <Icon size={tab.iconOnly ? 14 : 13} weight={active ? "fill" : "regular"} />}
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
