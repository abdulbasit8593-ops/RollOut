/**
 * The Storyboard tab's first body: the plans of the open project, read
 * through `plan.list` (the same door an agent uses) and read again whenever
 * the plan feed moves. The full Storyboard — one card per slot, the ad to
 * scale — replaces this component in a later step.
 */
import { useEffect, useState } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import type { PlanSummary } from "../summaries";
import { usePlanFeed } from "./feed";

type Answer = { plans: PlanSummary[]; total: number; hiddenArchived: number } | { error: string } | null;

export function StoryboardPlaceholder() {
  const version = usePlanFeed((s) => s.version);
  const [answer, setAnswer] = useState<Answer>(null);

  useEffect(() => {
    let live = true;
    void dispatch("plan.list", {}, { source: "ui" }).then((r) => {
      if (live) setAnswer(r.ok ? (r.value as Exclude<Answer, { error: string } | null>) : { error: r.error.message });
    });
    return () => {
      live = false;
    };
  }, [version]);

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 18, background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-ui)" }}>
      <h2 style={{ margin: "0 0 6px", fontFamily: "var(--font-head)", fontSize: 18, fontWeight: 600 }}>Storyboard</h2>
      <p style={{ margin: "0 0 14px", color: "var(--text-dim)" }}>The plan of record of each ad in this project. The full Storyboard arrives in the next step.</p>
      {answer === null ? (
        <p style={{ color: "var(--text-muted)" }}>Reading the plans…</p>
      ) : "error" in answer ? (
        <p style={{ color: "var(--danger)" }}>{answer.error}</p>
      ) : (
        <>
          <p style={{ margin: "0 0 8px" }}>
            Plans of this project: {answer.total === 0 ? "none yet" : answer.total}
            {answer.hiddenArchived > 0 ? ` (and ${answer.hiddenArchived} archived)` : ""}
          </p>
          <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
            {answer.plans.map((p) => (
              <li key={p.id}>
                <span style={{ color: "var(--text-bright)" }}>{p.title}</span>
                <span style={{ color: "var(--text-dim)" }}>
                  {" "}
                  · {p.playbook.label} v{p.playbook.version} · {p.slots} {p.slots === 1 ? "slot" : "slots"}
                  {p.script.confirmed ? "" : " · the script waits for a person"}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
