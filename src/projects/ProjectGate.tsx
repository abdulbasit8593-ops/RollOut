/**
 * Projects gallery: visual, category-organized overview of every project on
 * this machine. Accessed from the top bar's project chip (and shown on launch
 * only when no projects exist yet). Keeps the `.gate` and `.gate-row` hooks
 * used by the browser harness.
 */
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/dist/csr/ClockCounterClockwise";
import { FilmSlateIcon } from "@phosphor-icons/react/dist/csr/FilmSlate";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/csr/FolderOpen";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/csr/SquaresFour";
import { TrashSimpleIcon } from "@phosphor-icons/react/dist/csr/TrashSimple";
import { hasCommand, run } from "../commands/ui";
import { useDocs } from "../docs/docsStore";
import type { KitDocumentData } from "../docs/types";
import { PRIORITY } from "../kernel/media/scheduler";
import { usePicture } from "../media/card/usePicture";
import { toMediaSrc } from "../platform/platform";
import { getStorage } from "../storage/storage";
import { openDialog } from "../ui/dialogs";
import { enabledCategories } from "./categorySource";
import { openGateImportDialog } from "./GateImportDialog";
import { coverFromKit, displayCategoryOf, hasFinalEdit, initialsOf, type DisplayCategory } from "./projectMeta";
import { useProjects } from "./projectsStore";
import { PROJECT_CATEGORIES, type Project, type ProjectCategory } from "./types";

function relTime(t: number): string {
  if (!t) return "Not opened yet";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(t).toLocaleDateString();
}

function NewProjectBody({ close }: { close: () => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ProjectCategory>("Ai UGC");
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState("");
  const enabledNow = enabledCategories();

  const submit = async () => {
    setBusy(true);
    setFault("");
    const r = await run("project.create", { name, category });
    if (!r.ok) {
      setFault(r.error.message);
      setBusy(false);
      return;
    }
    close();
    void run("project.enter", { projectId: (r.value as { projectId: string }).projectId });
  };

  return (
    <div className="pg-dlg">
      <label className="dlg-field">
        <span>Project name</span>
        <input
          className="dlg-input"
          autoFocus
          placeholder="e.g. Summer Launch — Hook A"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && void submit()}
        />
      </label>
      <div className="dlg-field">
        <span>Category</span>
        <div className="gate-cats">
          {PROJECT_CATEGORIES.map((c) => {
            const enabled = enabledNow.has(c);
            return (
              <button
                key={c}
                type="button"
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
      </div>
      {fault ? <div className="sb-fault">{fault}</div> : null}
      <div className="pg-dlg-acts">
        <button type="button" className="panel-btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="panel-btn accent ico-btn" disabled={busy} onClick={() => void submit()}>
          <PlusIcon size={14} weight="bold" /> {busy ? "Creating…" : "Create project"}
        </button>
      </div>
    </div>
  );
}

function openNewProjectDialog(): void {
  void openDialog({
    title: "New project",
    subtitle: "Organize canvases, storyboard takes, briefs, and Studio cuts in one workspace.",
    width: 460,
    body: ({ close }) => <NewProjectBody close={close} />,
  });
}

interface ProjectEntry {
  project: Project;
  kit: KitDocumentData | null;
  category: DisplayCategory;
  coverPath: string | null;
  coverPosterKey: string | undefined;
  canvasCount: number;
  finalEdit: boolean;
}

function ProjectCard({
  entry,
  armed,
  onOpen,
  onArmDelete,
}: {
  entry: ProjectEntry;
  armed: boolean;
  onOpen: () => void;
  onArmDelete: () => void;
}) {
  const { project, kit, category, coverPath, coverPosterKey, canvasCount, finalEdit } = entry;
  const uid = useId();
  const posterPic = usePicture(coverPosterKey ?? null, { tier: "thumb", owner: `projects.cover:${project.id}:${uid}`, priority: PRIORITY.visible });
  const fileUrl = useMemo(() => (coverPath ? toMediaSrc(coverPath) : null), [coverPath]);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = posterPic.url ?? fileUrl;
  const showImg = Boolean(src && src !== failedSrc);
  const toneStyle = { "--pg-tone": `var(--${category.tone})` } as CSSProperties;
  const brand = kit?.brand?.trim() || null;
  const aspect = kit?.aspect?.trim() || null;

  return (
    <article className="pg-card gate-row" style={toneStyle} onClick={onOpen} title={project.name}>
      <div className="pg-thumb">
        {showImg && src ? (
          <img src={src} alt={project.name} loading="lazy" draggable={false} onError={() => setFailedSrc(src)} />
        ) : (
          <div className="pg-fallback" aria-hidden="true">
            <span className="pg-monogram">{initialsOf(project.name)}</span>
          </div>
        )}
        <div className="pg-scrim" aria-hidden="true" />
        <span className="pg-cat-badge">
          <i className="pg-dot" />
          {category.label}
        </span>
        <button
          type="button"
          className={`pg-del gate-del ico-btn ${armed ? "armed" : ""}`}
          title={armed ? "Click again to delete this project and all of its canvases, documents, and sequences" : "Delete project"}
          onClick={(e) => {
            e.stopPropagation();
            onArmDelete();
          }}
        >
          {armed ? "Sure?" : <TrashSimpleIcon size={13} />}
        </button>
        {(finalEdit || aspect) && (
          <div className="pg-thumb-foot">
            {finalEdit ? (
              <span className="pg-chip ok">
                <CheckCircleIcon size={11} weight="fill" /> Final edit
              </span>
            ) : null}
            {aspect ? <span className="pg-chip">{aspect}</span> : null}
          </div>
        )}
      </div>
      <div className="pg-body">
        {brand ? <div className="pg-brand ell">{brand}</div> : null}
        <h3 className="pg-title">{project.name}</h3>
        <div className="pg-meta">
          <span>{canvasCount === 1 ? "1 canvas" : `${canvasCount} canvases`}</span>
          <span aria-hidden="true">·</span>
          <span>{relTime(project.lastOpenedAt || project.createdAt)}</span>
        </div>
      </div>
    </article>
  );
}

export function ProjectGate() {
  const projects = useProjects((s) => s.projects);
  const docs = useDocs((s) => s.docs);
  const [query, setQuery] = useState("");
  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [grouped, setGrouped] = useState(true);
  const [armed, setArmed] = useState<string | null>(null);
  const [canvasCounts, setCanvasCounts] = useState<Record<string, number>>({});
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const probedIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    let alive = true;
    void getStorage()
      .listCanvases()
      .then((metas) => {
        if (!alive) return;
        const counts: Record<string, number> = {};
        for (const m of metas) {
          if (m.projectId) counts[m.projectId] = (counts[m.projectId] ?? 0) + 1;
        }
        setCanvasCounts(counts);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [projects]);

  useEffect(
    () => () => {
      if (armTimer.current) clearTimeout(armTimer.current);
    },
    [],
  );

  const kitByProject = useMemo(() => {
    const map = new Map<string, KitDocumentData>();
    for (const d of Object.values(docs)) {
      if (d.projectId && d.kit && !map.has(d.projectId)) map.set(d.projectId, d.kit);
    }
    return map;
  }, [docs]);

  const entries = useMemo<ProjectEntry[]>(() => {
    return Object.values(projects)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || b.createdAt - a.createdAt)
      .map((project) => {
        const kit = kitByProject.get(project.id) ?? null;
        return {
          project,
          kit,
          category: displayCategoryOf(project, kit),
          coverPath: project.coverPath ?? coverFromKit(kit),
          coverPosterKey: project.coverPosterKey,
          canvasCount: canvasCounts[project.id] ?? 0,
          finalEdit: hasFinalEdit(kit),
        };
      });
  }, [projects, kitByProject, canvasCounts]);

  // Lazily backfill covers from stored canvases only for projects without a cover or kit cover.
  useEffect(() => {
    const missing = entries
      .filter((e) => !e.coverPath && !e.coverPosterKey && e.canvasCount > 0 && !probedIds.current.has(e.project.id))
      .map((e) => e.project.id);
    if (missing.length === 0) return;
    for (const id of missing) probedIds.current.add(id);
    void useProjects.getState().resolveProjectCovers(missing);
  }, [entries]);

  const categoryTabs = useMemo(() => {
    const map = new Map<string, { cat: DisplayCategory; count: number }>();
    for (const e of entries) {
      const hit = map.get(e.category.key);
      if (hit) hit.count++;
      else map.set(e.category.key, { cat: e.category, count: 1 });
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.cat.order - b.cat.order);
  }, [entries]);

  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((e) => {
      if (selectedCat !== "all" && e.category.key !== selectedCat) return false;
      if (words.length === 0) return true;
      const hay = `${e.project.name} ${e.category.label} ${e.project.category} ${e.kit?.brand ?? ""} ${e.kit?.categoryLabel ?? ""} ${e.kit?.slug ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [entries, selectedCat, query]);

  const sections = useMemo(() => {
    const map = new Map<string, { cat: DisplayCategory; items: ProjectEntry[] }>();
    for (const e of filtered) {
      const hit = map.get(e.category.key);
      if (hit) hit.items.push(e);
      else map.set(e.category.key, { cat: e.category, items: [e] });
    }
    return [...map.values()].sort((a, b) => b.items.length - a.items.length || a.cat.order - b.cat.order);
  }, [filtered]);

  const open = (id: string) => void run("project.enter", { projectId: id });
  const handleArmDelete = (id: string) => {
    if (armTimer.current) clearTimeout(armTimer.current);
    if (armed === id) {
      setArmed(null);
      void run("project.delete", { projectId: id });
      return;
    }
    setArmed(id);
    armTimer.current = setTimeout(() => setArmed((cur) => (cur === id ? null : cur)), 2800);
  };

  return (
    <div className="gate">
      <div className="pg-wrap">
        <header className="pg-head">
          <div className="pg-head-copy">
            <div className="pg-title-row">
              <h1 className="pg-h1">Projects</h1>
              <span className="pg-total">{entries.length}</span>
            </div>
            <p className="pg-sub">Organized by production format. Open any workspace or import a kit.</p>
          </div>
          <div className="pg-head-acts">
            <label className="pg-search">
              <MagnifyingGlassIcon size={14} />
              <input
                type="search"
                placeholder="Search projects, brands…"
                aria-label="Search projects"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {hasCommand("plan.importKitProject") ? (
              <button type="button" className="panel-btn ico-btn pg-btn" onClick={() => openGateImportDialog()}>
                <FolderOpenIcon size={14} /> Import kit…
              </button>
            ) : null}
            <button type="button" className="panel-btn accent ico-btn pg-btn" onClick={() => openNewProjectDialog()}>
              <PlusIcon size={14} weight="bold" /> New project
            </button>
          </div>
        </header>

        {entries.length > 0 ? (
          <div className="pg-bar">
            <div className="pg-cats" role="tablist" aria-label="Filter by category">
              <button
                type="button"
                role="tab"
                aria-selected={selectedCat === "all"}
                className={`pg-cat-pill ${selectedCat === "all" ? "on" : ""}`}
                onClick={() => setSelectedCat("all")}
              >
                <span>All</span>
                <em>{entries.length}</em>
              </button>
              {categoryTabs.map(({ cat, count }) => (
                <button
                  key={cat.key}
                  type="button"
                  role="tab"
                  aria-selected={selectedCat === cat.key}
                  className={`pg-cat-pill ${selectedCat === cat.key ? "on" : ""}`}
                  style={{ "--pg-tone": `var(--${cat.tone})` } as CSSProperties}
                  onClick={() => setSelectedCat(cat.key)}
                >
                  <i className="pg-dot" />
                  <span>{cat.label}</span>
                  <em>{count}</em>
                </button>
              ))}
            </div>
            <div className="pg-view-toggle" role="group" aria-label="Layout">
              <button type="button" className={`pg-tog ${grouped ? "on" : ""}`} title="Group by category" onClick={() => setGrouped(true)}>
                <SquaresFourIcon size={13} weight={grouped ? "fill" : "regular"} /> Categories
              </button>
              <button type="button" className={`pg-tog ${!grouped ? "on" : ""}`} title="Sort all by recently opened" onClick={() => setGrouped(false)}>
                <ClockCounterClockwiseIcon size={13} weight={!grouped ? "fill" : "regular"} /> Recent
              </button>
            </div>
          </div>
        ) : null}

        {entries.length === 0 ? (
          <div className="pg-empty">
            <div className="pg-empty-ico">
              <FilmSlateIcon size={28} weight="duotone" />
            </div>
            <h2>No projects yet</h2>
            <p>Create a blank workspace or import an existing production kit folder to get started.</p>
            <div className="pg-empty-acts">
              <button type="button" className="panel-btn accent ico-btn pg-btn" onClick={() => openNewProjectDialog()}>
                <PlusIcon size={14} weight="bold" /> New project
              </button>
              {hasCommand("plan.importKitProject") ? (
                <button type="button" className="panel-btn ico-btn pg-btn" onClick={() => openGateImportDialog()}>
                  <FolderOpenIcon size={14} /> Import kit…
                </button>
              ) : null}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="pg-empty">
            <h2>No matching projects</h2>
            <p>Try a different search term or switch back to all categories.</p>
            <button
              type="button"
              className="panel-btn pg-btn"
              onClick={() => {
                setQuery("");
                setSelectedCat("all");
              }}
            >
              Clear filters
            </button>
          </div>
        ) : grouped && selectedCat === "all" && sections.length > 1 ? (
          <div className="pg-sections">
            {sections.map(({ cat, items }) => (
              <section key={cat.key} className="pg-section" style={{ "--pg-tone": `var(--${cat.tone})` } as CSSProperties}>
                <div className="pg-sec-head">
                  <i className="pg-dot lg" />
                  <h2 className="pg-sec-title">{cat.label}</h2>
                  <span className="pg-sec-count">{items.length}</span>
                  <span className="pg-sec-rule" aria-hidden="true" />
                </div>
                <div className="pg-grid">
                  {items.map((entry) => (
                    <ProjectCard
                      key={entry.project.id}
                      entry={entry}
                      armed={armed === entry.project.id}
                      onOpen={() => open(entry.project.id)}
                      onArmDelete={() => handleArmDelete(entry.project.id)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="pg-grid">
            {filtered.map((entry) => (
              <ProjectCard
                key={entry.project.id}
                entry={entry}
                armed={armed === entry.project.id}
                onOpen={() => open(entry.project.id)}
                onArmDelete={() => handleArmDelete(entry.project.id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
