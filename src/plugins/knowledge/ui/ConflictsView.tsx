/**
 * The Knowledge tab's Conflicts view: the groups `knowledge.conflicts`
 * answers — rules of the same kind and scope that set the same thing to
 * different values. Two active rules that disagree are both held back; the
 * person keeps one ("Keep this one" → `knowledge.settle`, the others become
 * replaced). The code never picks a winner, and free sentences never appear
 * here.
 */
import { useEffect, useState } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import { run } from "../../../commands/ui";
import { confirmDialog } from "../../../ui/dialogs";
import type { KnowledgeRecord } from "../../../kernel/protocol/harness";
import type { ConflictGroup } from "../conflicts";
import { useKnowledgeUi } from "./store";

interface Answer {
  groups: ConflictGroup[];
  total: number;
  heldBack: number;
}

const scopeText = (s: KnowledgeRecord["scope"]) => (s.level === "global" ? "global" : `${s.level}: ${s.target ?? "(any)"}`);
const valueText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));

export function ConflictsView() {
  const version = useKnowledgeUi((s) => s.version);
  const setFocus = useKnowledgeUi((s) => s.setFocus);
  const setMode = useKnowledgeUi((s) => s.setMode);
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void dispatch("knowledge.conflicts", {}, { source: "ui" }).then((r) => {
      if (!live) return;
      if (r.ok) {
        setData(r.value as Answer);
        setError("");
      } else setError(r.error.message);
    });
    return () => {
      live = false;
    };
  }, [version]);

  const keep = async (g: ConflictGroup, id: string) => {
    const kept = g.members.find((m) => m.id === id);
    const others = g.members.filter((m) => m.id !== id);
    const ok = await confirmDialog({
      title: `Keep "${kept?.title ?? id}"?`,
      message: `It becomes active, and ${others.length === 1 ? `"${others[0].title}" becomes` : `${others.length} other rules become`} replaced (kept in the store, given to no agent).`,
      okLabel: "Keep this one",
    });
    if (ok) await run("knowledge.settle", { keepId: id, replaceIds: others.map((m) => m.id) });
  };

  const open = (id: string) => {
    setMode("all");
    setFocus(id);
  };

  return (
    <div className="kn-pane">
      <div className="kn-note">
        Rules of the same kind and scope that set the same thing differently. Two active rules that disagree are both held back — no agent is given either — until you keep one. A proposal that disagrees waits in the group and changes nothing. Sentences are never compared by code.
      </div>
      {error ? <div className="kn-empty kn-fault">{error}</div> : data === null ? <div className="kn-empty">Reading the rules…</div> : data.groups.length === 0 ? (
        <div className="kn-empty">No rules disagree.{data.heldBack ? ` ${data.heldBack} rule${data.heldBack === 1 ? " is" : "s are"} still marked conflict by hand (All records).` : ""}</div>
      ) : (
        <>
          <div className="kn-note">{data.total} conflict{data.total === 1 ? "" : "s"} · {data.heldBack} rule{data.heldBack === 1 ? "" : "s"} held back</div>
          {data.groups.map((g) => (
            <section className="kn-group" key={g.key}>
              <h3>
                {g.ruleKind} · {g.target} <span className="kn-tag">{scopeText(g.scope)}</span>
              </h3>
              {g.members.map((m) => (
                <div className="kn-member" key={m.id}>
                  <button className="kn-link" onClick={() => open(m.id)} title="Open the record">{m.title}</button>
                  <code>{valueText(m.value)}</code>
                  <span className={`kn-tag ${m.status}`}>{m.status === "conflict" ? "held back" : m.status}</span>
                  <button className="kn-btn" onClick={() => void keep(g, m.id)}>Keep this one</button>
                </div>
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
