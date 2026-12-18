/**
 * Import one kit (`rollout_kit.json` or legacy `project/1` folder)
 * into the current project or as its own new project, OR scan a
 * `kits/` folder and batch-import selected kits as separate projects.
 */
import { useMemo, useState } from "react";
import { run } from "../../../commands/ui";
import { openDialog } from "../../../ui/dialogs";
import { isTauri } from "../../../platform/platform";
import type { RollOutIndexEntry } from "../kit/rolloutKitTypes";
import { readKitIndex } from "../kit/readKit";
import { openPlan } from "./storyboardStore";

interface ImportReport {
  mediaRecords: number;
  takes: number;
  missingFiles: number;
  marks: number;
  slots: Record<string, number>;
  references: number;
  warnings: string[];
}

interface BatchResult {
  total: number;
  imported: { slug: string; title: string; projectId: string; planId: string; canvases: number; takes: number }[];
  skipped: { slug: string; title: string; projectId: string; reason: string }[];
  failed: { slug: string; title: string; error: string }[];
}

export interface OpenImportKitOptions {
  asNewProject?: boolean;
  mode?: "single" | "batch";
}

async function pickFolder(title: string): Promise<string | null> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title });
    return typeof picked === "string" ? picked : null;
  } catch {
    return null;
  }
}

function Report({ r, canvases, projectName }: { r: ImportReport; canvases: number; projectName?: string }) {
  const kinds = Object.entries(r.slots)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  return (
    <div className="sb-report">
      {projectName && <p><strong>{projectName}</strong></p>}
      <p>{`${r.takes} takes from ${r.mediaRecords} media records (${r.missingFiles} missing on disk), ${r.marks} decisions, ${r.references} references, ${canvases} canvases; slots: ${kinds || "none"}.`}</p>
      {r.warnings.length > 0 ? (
        <>
          <p className="dlg-hint">Notes from the importer:</p>
          <ul className="sb-report-warn">
            {r.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="dlg-hint">Nothing had to be guessed.</p>
      )}
    </div>
  );
}

function BatchSummary({ b }: { b: BatchResult }) {
  return (
    <div className="sb-report">
      <p>{`Imported ${b.imported.length} of ${b.total} kits (${b.skipped.length} skipped, ${b.failed.length} failed).`}</p>
      {b.imported.length > 0 && (
        <ul className="sb-report-warn">
          {b.imported.map((x) => (
            <li key={x.slug}>{`${x.title} — ${x.canvases} canvases, ${x.takes} takes`}</li>
          ))}
        </ul>
      )}
      {b.failed.length > 0 && (
        <>
          <p className="dlg-hint">Failed:</p>
          <ul className="sb-report-warn">
            {b.failed.map((x) => (
              <li key={x.slug}>{`${x.title}: ${x.error}`}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const stripQuotes = (raw: string): string => {
  const t = raw.trim();
  return t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'")) ? t.slice(1, -1).trim() : t;
};

function ImportForm({ close, initial }: { close: () => void; initial?: OpenImportKitOptions }) {
  const [mode, setMode] = useState<"single" | "batch">(initial?.mode ?? "single");
  const [path, setPath] = useState("");
  const [asNewProject, setAsNewProject] = useState(Boolean(initial?.asNewProject));
  const [buildCanvases, setBuildCanvases] = useState(true);
  const [skipExisting, setSkipExisting] = useState(true);
  const [showPractice, setShowPractice] = useState(false);
  const [entries, setEntries] = useState<RollOutIndexEntry[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState("");
  const [singleResult, setSingleResult] = useState<{ report: ImportReport; canvases: number; projectName?: string } | null>(null);
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);

  const visibleEntries = useMemo(() => (entries ?? []).filter((e) => showPractice || !e.isPractice), [entries, showPractice]);
  const selectedSlugs = useMemo(() => visibleEntries.filter((e) => checked.has(e.slug)).map((e) => e.slug), [visibleEntries, checked]);

  const scanFolder = async (folder: string) => {
    const trimmed = folder.trim();
    if (!trimmed) return setFault("Type or choose the kits folder.");
    setBusy(true);
    setFault("");
    try {
      const idx = await readKitIndex(trimmed);
      setEntries(idx.kits);
      setChecked(new Set(idx.kits.filter((k) => !k.isPractice).map((k) => k.slug)));
      if (idx.kits.length === 0) setFault("No kits with rollout_kit.json were found in that folder.");
    } catch (e) {
      setEntries(null);
      setFault(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const choose = async () => {
    const p = await pickFolder(mode === "batch" ? "Choose kits folder" : "Choose a kit folder");
    if (!p) return;
    setPath(p);
    if (mode === "batch") void scanFolder(p);
  };

  const doImportSingle = async () => {
    const clean = stripQuotes(path);
    if (!clean) return setFault("Type or choose the kit's folder.");
    setBusy(true);
    setFault("");
    const cmd = asNewProject ? "plan.importKitProject" : "plan.importKit";
    const r = await run(cmd, asNewProject ? { path: clean, buildCanvases, open: true } : { path: clean, buildCanvases });
    setBusy(false);
    if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
    if (asNewProject) {
      const v = r.value as { projectName: string; canvases: unknown[]; report: ImportReport | null; skipped: boolean };
      if (v.report) setSingleResult({ report: v.report, canvases: v.canvases.length, projectName: v.projectName });
      else close();
    } else {
      const v = r.value as { planId: string; canvases?: unknown[]; report: ImportReport };
      setSingleResult({ report: v.report, canvases: v.canvases?.length ?? 0 });
      void openPlan(v.planId);
    }
  };

  const doImportBatch = async () => {
    const clean = stripQuotes(path);
    if (!clean) return setFault("Type or choose the kits folder.");
    if (entries && selectedSlugs.length === 0) return setFault("Select at least one kit to import.");
    setBusy(true);
    setFault("");
    const r = await run("plan.importKitsBatch", {
      path: clean,
      ...(entries ? { slugs: selectedSlugs } : { includePractice: showPractice }),
      buildCanvases,
      ifExists: skipExisting ? "skip" : "createNew",
    });
    setBusy(false);
    if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
    setBatchResult(r.value as BatchResult);
  };

  if (singleResult) {
    return (
      <div className="dlg-form">
        <Report r={singleResult.report} canvases={singleResult.canvases} projectName={singleResult.projectName} />
        <div className="sb-dlg-acts">
          <span className="sb-grow" />
          <button type="button" className="panel-btn accent" onClick={close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  if (batchResult) {
    return (
      <div className="dlg-form">
        <BatchSummary b={batchResult} />
        <div className="sb-dlg-acts">
          <span className="sb-grow" />
          <button type="button" className="panel-btn accent" onClick={close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dlg-form">
      <div className="kit-imp-modes">
        <button type="button" className={`facet-chip ${mode === "single" ? "on" : ""}`} onClick={() => { setMode("single"); setFault(""); }}>
          Single kit
        </button>
        <button type="button" className={`facet-chip ${mode === "batch" ? "on" : ""}`} onClick={() => { setMode("batch"); setFault(""); }}>
          All kits folder
        </button>
      </div>

      <label className="dlg-field">
        <span>{mode === "batch" ? "Kits folder (contains rollout_index.json)" : "Kit folder"}</span>
        <input
          className="dlg-input"
          value={path}
          placeholder={mode === "batch" ? "C:\\path\\to\\flow-pilot-testing-data\\kits" : "D:\\Projects\\my-ad"}
          onChange={(e) => setPath(e.target.value)}
        />
      </label>

      {mode === "single" ? (
        <>
          <div className="dlg-hint">
            Supports kit manifests (<code className="kit-code">rollout_kit.json</code>) and legacy <code className="kit-code">project/1</code> folders. Media files stay on disk and are never copied.
          </div>
          <label className="kit-imp-opt">
            <input type="checkbox" checked={asNewProject} onChange={(e) => setAsNewProject(e.target.checked)} />
            <span>Create a new RollOut project for this kit</span>
          </label>
          <label className="kit-imp-opt">
            <input type="checkbox" checked={buildCanvases} onChange={(e) => setBuildCanvases(e.target.checked)} />
            <span>Build section canvases and References &amp; Cuts overview</span>
          </label>
        </>
      ) : (
        <>
          <div className="kit-row-top">
            <button type="button" className="panel-btn" disabled={busy} onClick={() => void scanFolder(path)}>
              {entries ? "Reload list" : "Load kits"}
            </button>
            <label className="kit-imp-opt">
              <input type="checkbox" checked={showPractice} onChange={(e) => setShowPractice(e.target.checked)} />
              <span>Show practice &amp; test kits</span>
            </label>
            {entries && (
              <div className="kit-chips">
                <button type="button" className="kit-mini-link" onClick={() => setChecked(new Set(visibleEntries.map((e) => e.slug)))}>
                  All
                </button>
                <button type="button" className="kit-mini-link" onClick={() => setChecked(new Set())}>
                  None
                </button>
              </div>
            )}
          </div>

          {entries && (
            <div className="kit-imp-list">
              {visibleEntries.map((e) => (
                <label key={e.slug} className="kit-imp-row">
                  <input
                    type="checkbox"
                    checked={checked.has(e.slug)}
                    onChange={(ev) => {
                      const next = new Set(checked);
                      if (ev.target.checked) next.add(e.slug);
                      else next.delete(e.slug);
                      setChecked(next);
                    }}
                  />
                  <span className="kit-imp-row-main">
                    <span className="ell">{e.title}</span>
                    <span className="kit-imp-row-meta">
                      {[e.slug, e.categoryLabel || e.category, e.spanCount ? `${e.spanCount} spans` : "", e.finalEditNotHere ? "no final edit here" : "final edit"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}

          <label className="kit-imp-opt">
            <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
            <span>Skip kits that already have a project with the same name</span>
          </label>
          <label className="kit-imp-opt">
            <input type="checkbox" checked={buildCanvases} onChange={(e) => setBuildCanvases(e.target.checked)} />
            <span>Build canvases for each imported kit</span>
          </label>
        </>
      )}

      {fault ? <div className="sb-fault">{fault}</div> : null}
      <div className="sb-dlg-acts">
        {isTauri ? (
          <button type="button" className="panel-btn" disabled={busy} onClick={() => void choose()}>
            Choose folder…
          </button>
        ) : null}
        <span className="sb-grow" />
        <button type="button" className="panel-btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="panel-btn accent" disabled={busy} onClick={() => void (mode === "batch" ? doImportBatch() : doImportSingle())}>
          {busy ? "Importing…" : mode === "batch" && entries ? `Import ${selectedSlugs.length} kit${selectedSlugs.length === 1 ? "" : "s"}` : "Import"}
        </button>
      </div>
    </div>
  );
}

export function openImportKitDialog(opts?: OpenImportKitOptions): void {
  void openDialog({
    title: "Import production kit",
    subtitle: "Each kit links its media in place — nothing is copied.",
    width: 560,
    closeOnBackdrop: false,
    body: ({ close }) => <ImportForm close={close} initial={opts} />,
  });
}
