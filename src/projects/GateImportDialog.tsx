/**
 * Core-only dialog opened from the Project Gate to import one production kit or
 * a whole `kits/` folder into separate RollOut projects. Dispatches
 * `plan.importKitProject` / `plan.importKitsBatch` over the command bus without
 * importing any plugin module.
 */
import { useMemo, useState } from "react";
import { run } from "../commands/ui";
import { isTauri } from "../platform/platform";
import { openDialog } from "../ui/dialogs";

interface IndexEntry {
  slug: string;
  title: string;
  category?: string;
  categoryLabel?: string;
  isPractice?: boolean;
  spanCount?: number;
  finalEditNotHere?: boolean;
}

interface BatchResult {
  total: number;
  imported: { slug: string; title: string; projectId: string; canvases: number; takes: number }[];
  skipped: { slug: string; title: string; reason: string }[];
  failed: { slug: string; title: string; error: string }[];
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

const stripQuotes = (raw: string): string => {
  const t = raw.trim();
  return t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'")) ? t.slice(1, -1).trim() : t;
};

async function readIndexEntries(folder: string): Promise<IndexEntry[]> {
  const fs = await import("@tauri-apps/plugin-fs");
  const base = stripQuotes(folder).replace(/\\/g, "/").replace(/\/+$/, "");
  const indexPath = /\/rollout_index\.json$/i.test(base) ? base : `${base}/rollout_index.json`;
  if (await fs.exists(indexPath)) {
    const parsed = JSON.parse(await fs.readTextFile(indexPath)) as { kits?: IndexEntry[] };
    return Array.isArray(parsed.kits) ? parsed.kits : [];
  }
  const items = await fs.readDir(base);
  const out: IndexEntry[] = [];
  for (const it of items.filter((e) => e.isDirectory).sort((a, b) => a.name.localeCompare(b.name))) {
    const mp = `${base}/${it.name}/rollout_kit.json`;
    if (!(await fs.exists(mp))) continue;
    try {
      const raw = JSON.parse(await fs.readTextFile(mp)) as { slug?: string; title?: string; category?: string; categoryLabel?: string; isPractice?: boolean; document?: { spans?: unknown[] }; finalEdit?: { notCompletedHere?: boolean } };
      out.push({
        slug: raw.slug || it.name,
        title: raw.title || raw.slug || it.name,
        category: raw.category,
        categoryLabel: raw.categoryLabel,
        isPractice: Boolean(raw.isPractice),
        spanCount: Array.isArray(raw.document?.spans) ? raw.document!.spans.length : 0,
        finalEditNotHere: Boolean(raw.finalEdit?.notCompletedHere),
      });
    } catch {
      /* skip malformed preview entry; batch import will report it */
    }
  }
  return out;
}

function GateImportBody({ close }: { close: () => void }) {
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [path, setPath] = useState("");
  const [buildCanvases, setBuildCanvases] = useState(true);
  const [skipExisting, setSkipExisting] = useState(true);
  const [showPractice, setShowPractice] = useState(false);
  const [entries, setEntries] = useState<IndexEntry[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState("");
  const [batch, setBatch] = useState<BatchResult | null>(null);

  const visible = useMemo(() => (entries ?? []).filter((e) => showPractice || !e.isPractice), [entries, showPractice]);
  const selected = useMemo(() => visible.filter((e) => checked.has(e.slug)).map((e) => e.slug), [visible, checked]);

  const scan = async (folder: string) => {
    const trimmed = folder.trim();
    if (!trimmed) return setFault("Type or choose the kits folder.");
    setBusy(true);
    setFault("");
    try {
      const list = await readIndexEntries(trimmed);
      setEntries(list);
      setChecked(new Set(list.filter((k) => !k.isPractice).map((k) => k.slug)));
      if (list.length === 0) setFault("No kits were found in that folder.");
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
    if (mode === "batch" && isTauri) void scan(p);
  };

  const submit = async () => {
    const clean = stripQuotes(path);
    if (!clean) return setFault("Type or choose a folder path.");
    setBusy(true);
    setFault("");
    if (mode === "single") {
      const r = await run("plan.importKitProject", { path: clean, buildCanvases, open: true });
      setBusy(false);
      if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
      close();
      return;
    }
    if (entries && selected.length === 0) {
      setBusy(false);
      return setFault("Select at least one kit to import.");
    }
    const r = await run("plan.importKitsBatch", {
      path: clean,
      ...(entries ? { slugs: selected } : { includePractice: showPractice }),
      buildCanvases,
      ifExists: skipExisting ? "skip" : "createNew",
    });
    setBusy(false);
    if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
    setBatch(r.value as BatchResult);
  };

  if (batch) {
    return (
      <div className="dlg-form">
        <div className="sb-report">
          <p>{`Imported ${batch.imported.length} of ${batch.total} kits (${batch.skipped.length} skipped, ${batch.failed.length} failed).`}</p>
          {batch.failed.length > 0 && (
            <ul className="sb-report-warn">
              {batch.failed.map((f) => (
                <li key={f.slug}>{`${f.title}: ${f.error}`}</li>
              ))}
            </ul>
          )}
        </div>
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
        <span>{mode === "batch" ? "Kits folder" : "Kit folder"}</span>
        <input
          className="dlg-input"
          value={path}
          placeholder={mode === "batch" ? "C:\\path\\to\\flow-pilot-testing-data\\kits" : "C:\\path\\to\\flow-pilot-testing-data\\kits\\my-kit"}
          onChange={(e) => setPath(e.target.value)}
        />
      </label>
      <div className="dlg-hint">
        {mode === "batch"
          ? "Creates one RollOut project per selected kit with its canvases and Brief document. Media stays on disk."
          : "Creates a new RollOut project for this kit, builds its canvases and Brief document, and opens it."}
      </div>
      {mode === "batch" && (
        <>
          <div className="kit-row-top">
            {isTauri && (
              <button type="button" className="panel-btn" disabled={busy} onClick={() => void scan(path)}>
                {entries ? "Reload list" : "Load kits"}
              </button>
            )}
            <label className="kit-imp-opt">
              <input type="checkbox" checked={showPractice} onChange={(e) => setShowPractice(e.target.checked)} />
              <span>Show practice &amp; test kits</span>
            </label>
          </div>
          {entries && (
            <div className="kit-imp-list">
              {visible.map((e) => (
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
            <span>Skip existing projects with the same name</span>
          </label>
        </>
      )}
      <label className="kit-imp-opt">
        <input type="checkbox" checked={buildCanvases} onChange={(e) => setBuildCanvases(e.target.checked)} />
        <span>Build section canvases and References &amp; Cuts overview</span>
      </label>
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
        <button type="button" className="panel-btn accent" disabled={busy} onClick={() => void submit()}>
          {busy ? "Importing…" : mode === "batch" && entries ? `Import ${selected.length} kit${selected.length === 1 ? "" : "s"}` : "Import"}
        </button>
      </div>
    </div>
  );
}

export function openGateImportDialog(): void {
  void openDialog({
    title: "Import production kit",
    subtitle: "Each kit becomes its own RollOut project; media files stay in place.",
    width: 560,
    closeOnBackdrop: false,
    body: ({ close }) => <GateImportBody close={close} />,
  });
}
