/**
 * The Storyboard's top header: displays the imported kit's Script Summary
 * (moved here from the Document tab) and, only when a new plan's script has
 * not been confirmed yet, the confirmation banner.
 */
import { hasCommand, run } from "../../../commands/ui";
import type { KitScriptSummary } from "../../../docs/kitSummary";
import type { Plan } from "../../../kernel/protocol/harness";

export function PlanHeader({ plan, summary }: { plan: Plan | null; summary: KitScriptSummary | null }) {
  const scriptWaiting = plan !== null && plan.script.confirmedAt === undefined;
  const canConfirm = plan !== null && hasCommand("plan.confirmScript") && !plan.readOnly;

  if (!summary && !scriptWaiting) return null;

  return (
    <header className="sb-head">
      {summary ? (
        <section className="sb-summary" aria-label="Script summary">
          <div className="sb-summary-label">Script summary</div>
          <div className="sb-summary-stats">
            <div className="sb-stat">
              <b>{summary.spans}</b>
              <span>Spans</span>
            </div>
            <div className="sb-stat">
              <b>{summary.matched}</b>
              <span>Matched</span>
            </div>
            <div className="sb-stat tone-ok">
              <b>{summary.approved}</b>
              <span>Approved</span>
            </div>
            <div className={`sb-stat${summary.openRequests > 0 ? " tone-warn" : ""}`}>
              <b>{summary.openRequests}</b>
              <span>Open requests</span>
            </div>
          </div>
          {summary.takeaway ? (
            <p className="sb-summary-note" title={summary.takeaway}>
              {summary.takeaway}
            </p>
          ) : null}
        </section>
      ) : null}

      {scriptWaiting && plan ? (
        <div className="sb-script">
          <span className="sb-script-text" title={plan.script.firstLine}>
            {`Confirm script: ${plan.script.source} — “${plan.script.firstLine}”`}
          </span>
          <button
            type="button"
            className="sb-btn primary"
            disabled={!canConfirm}
            title={canConfirm ? "Confirm this is the script to unlock planning" : "This plan is read-only."}
            onClick={() => void run("plan.confirmScript", { planId: plan.id })}
          >
            This is the script
          </button>
        </div>
      ) : null}
    </header>
  );
}
