/**
 * "Start a new plan": the app's popup (src/ui/dialogs.tsx) with a form — the
 * working title, the playbook (`plan.playbooks`, newest versions first), the
 * provider (empty = the playbook's), and the script: where it came from and
 * its text. "Use the Documents script" (offered when the Documents commands
 * exist) fills both from the project's script document. Create dispatches
 * `plan.create` as the person; the new plan becomes the current one, and the
 * script gate waits for a person to confirm the script.
 */
import { useEffect, useState } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import { hasCommand, run } from "../../../commands/ui";
import { openDialog } from "../../../ui/dialogs";
import type { PlaybookSummary } from "../summaries";
import { openPlan } from "./storyboardStore";

interface DocView {
  name: string;
  groups: { kind: "hook" | "paragraph"; lines: { text: string }[] }[];
}

/** a Documents script as text the plan's script reader knows: "Hook N" headings for hooks, one "Body" for the paragraphs */
export function scriptTextOfDoc(doc: DocView): string {
  const out: string[] = [];
  let hook = 0;
  let bodyOpen = false;
  for (const g of doc.groups) {
    const lines = g.lines.map((l) => l.text.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (g.kind === "hook") {
      out.push(`Hook ${++hook}`, ...lines, "");
      bodyOpen = false;
    } else {
      if (!bodyOpen) out.push("Body");
      out.push(...lines, "");
      bodyOpen = true;
    }
  }
  return out.join("\n").trim();
}

async function readDocumentsScript(): Promise<{ source: string; text: string } | string> {
  const list = await dispatch("docs.list", {}, { source: "ui" });
  if (!list.ok) return list.error.message;
  const docs = list.value as { docId: string; name: string; selected: boolean }[];
  const pick = docs.find((d) => d.selected) ?? docs[0];
  if (!pick) return "This project has no Documents script yet.";
  const got = await dispatch("docs.get", { docId: pick.docId }, { source: "ui" });
  if (!got.ok) return got.error.message;
  const text = scriptTextOfDoc(got.value as DocView);
  return text ? { source: `Documents: ${pick.name}`, text } : `The document "${pick.name}" has no lines yet.`;
}

function NewPlanForm({ close }: { close: () => void }) {
  const [playbooks, setPlaybooks] = useState<PlaybookSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [playbook, setPlaybook] = useState("");
  const [provider, setProvider] = useState("");
  const [source, setSource] = useState("typed in the app");
  const [text, setText] = useState("");
  const [fault, setFault] = useState("");
  const [busy, setBusy] = useState(false);
  const docsReadable = hasCommand("docs.list") && hasCommand("docs.get");

  useEffect(() => {
    let live = true;
    void dispatch("plan.playbooks", {}, { source: "ui" }).then((r) => {
      if (!live) return;
      if (!r.ok) {
        setFault(r.error.message);
        setPlaybooks([]);
        return;
      }
      const all = (r.value as { playbooks: PlaybookSummary[] }).playbooks;
      const latest = all.filter((p) => p.latest);
      setPlaybooks(latest);
      setPlaybook((cur) => cur || (latest[0] ? latest[0].id : ""));
    });
    return () => {
      live = false;
    };
  }, []);

  const create = async () => {
    if (!title.trim()) return setFault("Give the plan a working title.");
    if (!playbook) return setFault("Choose a playbook.");
    if (!text.trim()) return setFault("Paste the script (or take the Documents script).");
    setBusy(true);
    const r = await run("plan.create", { title: title.trim(), playbookId: playbook, ...(provider.trim() ? { provider: provider.trim() } : {}), script: { source: source.trim() || "typed in the app", text } });
    setBusy(false);
    if (!r.ok) return setFault(r.error.detail ? `${r.error.message} ${r.error.detail}` : r.error.message);
    close();
    void openPlan((r.value as { planId: string }).planId);
  };

  const fromDocs = async () => {
    setBusy(true);
    const got = await readDocumentsScript();
    setBusy(false);
    if (typeof got === "string") return setFault(got);
    setSource(got.source);
    setText(got.text);
    setFault("");
  };

  const chosen = playbooks?.find((p) => p.id === playbook);
  return (
    <div className="dlg-form">
      <label className="dlg-field">
        <span>Working title</span>
        <input className="dlg-input" value={title} placeholder="e.g. WK 52 — the night routine" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="dlg-row">
        <label className="dlg-field">
          <span>Playbook</span>
          <select className="dlg-select" value={playbook} disabled={!playbooks?.length} onChange={(e) => setPlaybook(e.target.value)}>
            {(playbooks ?? []).map((p) => (
              <option key={p.id} value={p.id}>{`${p.label} v${p.version}`}</option>
            ))}
          </select>
        </label>
        <label className="dlg-field">
          <span>Provider</span>
          <input className="dlg-input" value={provider} placeholder="the playbook's default" onChange={(e) => setProvider(e.target.value)} />
        </label>
      </div>
      {chosen ? <div className="dlg-hint">{chosen.description || chosen.category}</div> : null}
      <label className="dlg-field">
        <span>Script comes from</span>
        <input className="dlg-input" value={source} onChange={(e) => setSource(e.target.value)} />
      </label>
      <label className="dlg-field">
        <span>Script</span>
        <textarea className="dlg-input sb-dlg-area" rows={9} value={text} placeholder={"Hook 1\nYour first hook line.\n\nBody\nThe body, one sentence after another."} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="dlg-hint">Headings Hook 1 / Body / CTA split the script; a person confirms it before anything is planned.</div>
      {fault ? <div className="sb-fault">{fault}</div> : null}
      <div className="sb-dlg-acts">
        {docsReadable ? (
          <button type="button" className="panel-btn" disabled={busy} onClick={() => void fromDocs()}>
            Use the Documents script
          </button>
        ) : null}
        <span className="sb-grow" />
        <button type="button" className="panel-btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="panel-btn accent" disabled={busy || playbooks === null} onClick={() => void create()}>
          Create plan
        </button>
      </div>
    </div>
  );
}

export function openNewPlanDialog(): void {
  void openDialog({ title: "Start a new plan", subtitle: "The plan of record of one ad: its script, its slots, every take.", width: 560, closeOnBackdrop: false, body: ({ close }) => <NewPlanForm close={close} /> });
}
