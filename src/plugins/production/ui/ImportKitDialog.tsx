/**
 * "Import a finished kit": the app's popup with a folder path — typed, or
 * chosen with the desktop app's folder picker — then `plan.importKit` as the
 * person, and the importer's report in the same dialog (what it found, what it
 * guessed). The imported plan becomes the current one; the kit folder is only
 * read, never changed.
 */
import { useState } from "react";
import { run } from "../../../commands/ui";
import { openDialog } from "../../../ui/dialogs";
import { isTauri } from "../../../platform/platform";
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

async function pickFolder(): Promise<string | null> {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title: "The finished kit's folder" });
    return typeof picked === "string" ? picked : null;
  } catch {
    return null;
  }
}

function Report({ r }: { r: ImportReport }) {
  const kinds = Object.entries(r.slots)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ");
  return (
    <div className="sb-report">
      <p>{`${r.takes} takes from ${r.mediaRecords} media records (${r.missingFiles} with a missing file), ${r.marks} decisions, ${r.references} references; slots: ${kinds || "none"}.`}</p>
      {r.warnings.length > 0 ? (
        <>
          <p className="dlg-hint">What the importer guessed or could not place:</p>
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

function ImportForm({ close }: { close: () => void }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState("");
  const [report, setReport] = useState<ImportReport | null>(null);

  const choose = async () => {
    const p = await pickFolder();
    if (p) setPath(p);
  };
  const doImport = async () => {
    if (!path.trim()) return setFault("Type or choose the kit's folder.");
    setBusy(true);
    setFault("");
    const r = await run("plan.importKit", { path: path.trim() });
    setBusy(false);
    if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
    const v = r.value as { planId: string; report: ImportReport };
    setReport(v.report);
    void openPlan(v.planId);
  };

  if (report) {
    return (
      <div className="dlg-form">
        <Report r={report} />
        <div className="sb-dlg-acts">
          <span className="sb-grow" />
          <button type="button" className="panel-btn accent" onClick={close}>
            Show it
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="dlg-form">
      <label className="dlg-field">
        <span>Kit folder</span>
        <input className="dlg-input" value={path} placeholder={"D:\\Projects\\my-ad"} onChange={(e) => setPath(e.target.value)} />
      </label>
      <div className="dlg-hint">A finished kit in the project standard: project.json, media.json, plan/ and review/. It becomes a read-only plan; the folder is only read.</div>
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
        <button type="button" className="panel-btn accent" disabled={busy} onClick={() => void doImport()}>
          {busy ? "Importing…" : "Import"}
        </button>
      </div>
    </div>
  );
}

export function openImportKitDialog(): void {
  void openDialog({ title: "Import a finished kit", subtitle: "Every media record becomes a take; the kit's marks keep their history.", width: 520, closeOnBackdrop: false, body: ({ close }) => <ImportForm close={close} /> });
}
