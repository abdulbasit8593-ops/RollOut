/**
 * The Storyboard's head: which plan, where it stands, and the person's
 * decisions about it.
 *
 *   [plan ▾] AI avatar + b-rolls v1 · read-only                    [New plan…] [Import kit…]
 *   Brief ✓ ─ Plan ✓ ─ Cast & product ✓ ─ Frames ● 14 to review ─ Videos ○      trust: off
 *   Spend 212 of 400 approved [Approve spend…]                     [Request gate] [Pass gate]
 *   Script: brief.txt — "Every evening starts the same way." [This is the script]  (only while waiting)
 *
 * The stages come from the plan's own gates (the current stage is the first
 * one not passed); "N to review" counts the reviewed parts of that stage that
 * wait for a person. Every button dispatches as the person (`run`, source
 * "ui"); a button whose command is not registered yet is disabled and says so.
 * Choosing the plan is view state (kept per project).
 */
import { hasCommand, run } from "../../../commands/ui";
import type { Plan } from "../../../kernel/protocol/harness";
import type { PlanSummary } from "../summaries";
import type { StageView } from "./derive";
import { approveSpend, passGate } from "./actions";
import { openImportKitDialog } from "./ImportKitDialog";
import { openNewPlanDialog } from "./NewPlanDialog";
import { openPlan, type SpendTotals } from "./storyboardStore";

const LATER = "Arrives with the review commands (not in this build yet).";
const STAGE_GLYPH: Record<StageView["stages"][number]["state"], string> = { passed: "✓", current: "●", waiting: "◐", todo: "○" };

const credits = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function PlanPicker({ plans, planId }: { plans: PlanSummary[]; planId: string | null }) {
  return (
    <select className="sb-select" aria-label="Plan" value={planId ?? ""} onChange={(e) => void openPlan(e.target.value || null)}>
      {plans.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title}
        </option>
      ))}
    </select>
  );
}

/** the actions every state of the head offers: start a plan, import a kit */
export function PlanMakers() {
  return (
    <span className="sb-head-acts">
      <button type="button" className="sb-btn" disabled={!hasCommand("plan.create")} onClick={() => openNewPlanDialog()}>
        New plan…
      </button>
      <button type="button" className="sb-btn" disabled={!hasCommand("plan.importKit")} onClick={() => openImportKitDialog()}>
        Import kit…
      </button>
    </span>
  );
}

export function PlanHeader({ plan, plans, stages, review, spend }: { plan: Plan; plans: PlanSummary[]; stages: StageView; review: Record<string, number>; spend: SpendTotals | null }) {
  const current = stages.stages.find((s) => s.id === stages.current) ?? null;
  const trustOn = plan.trust[stages.current]?.on === true;
  const gateOpen = !!current && current.gate && current.state !== "passed";
  const requested = plan.gates[stages.current]?.state === "waiting";
  const scriptWaiting = plan.script.confirmedAt === undefined;
  const can = (name: string): boolean => hasCommand(name) && !plan.readOnly;
  const why = (name: string, text: string): string => (!hasCommand(name) ? LATER : plan.readOnly ? "This plan is read-only: an imported kit is never changed." : text);
  return (
    <header className="sb-head">
      <div className="sb-head-row">
        <PlanPicker plans={plans} planId={plan.id} />
        <span className="sb-plan-meta">
          {`${plan.playbook.frozen.label} v${plan.playbook.version}`}
          {plan.brand ? ` · ${plan.brand}` : ""}
          {plan.provider ? ` · provider ${plan.provider}` : ""}
          {plan.readOnly ? " · read-only" : ""}
          {plan.source.kind === "kit" ? " · imported kit" : ""}
        </span>
        <span className="sb-grow" />
        <PlanMakers />
      </div>
      <div className="sb-head-row">
        <ol className="sb-stages" aria-label="Stages">
          {stages.stages.map((s) => (
            <li
              key={s.id}
              data-state={s.state}
              title={`${s.label}: ${s.state === "passed" ? "passed" : s.state === "current" ? "the current stage" : s.state === "waiting" ? "asked to pass" : "to come"}${s.blockers.length && s.state !== "passed" ? ` · ${s.blockers.length} slot${s.blockers.length === 1 ? "" : "s"} without an approved take` : ""}`}
            >
              {`${s.label} ${STAGE_GLYPH[s.state]}${s.state === "current" && review[s.id] ? ` ${review[s.id]} to review` : ""}${s.state === "current" && plan.gates[s.id]?.state === "waiting" ? " · waiting for you" : ""}`}
            </li>
          ))}
        </ol>
        <span className="sb-grow" />
        <button
          type="button"
          className={`sb-btn sb-trust${trustOn ? " on" : ""}`}
          disabled={!can("plan.setTrust") || !current}
          title={why("plan.setTrust", `Trust this phase (${current?.label ?? "—"}): when on, an agent's approval of a take made in this stage is recorded as approved by trust. Only a person switches it.`)}
          onClick={() => void run("plan.setTrust", { planId: plan.id, stage: stages.current, on: !trustOn })}
        >
          {`trust: ${trustOn ? "on" : "off"}`}
        </button>
      </div>
      <div className="sb-head-row">
        {spend ? (
          <span className="sb-spend" title={`approved ${credits(spend.approved)} · used ${credits(spend.used)} · held by work still running ${credits(spend.held)} · left ${credits(spend.remaining)} (credits, this session)`}>
            {`Spend ${credits(spend.used)} of ${credits(spend.approved)} approved`}
          </span>
        ) : (
          <span className="sb-none">spend: not known</span>
        )}
        <button type="button" className="sb-btn" disabled={!hasCommand("spend.approve")} title="Approve an amount of credits paid work for this plan may spend (only a person can)" onClick={() => void approveSpend(plan.id)}>
          Approve spend…
        </button>
        <span className="sb-grow" />
        <button
          type="button"
          className="sb-btn"
          disabled={!can("plan.requestGate") || !gateOpen || requested}
          title={why("plan.requestGate", requested ? "This gate is already asked for." : `Ask to pass the "${current?.label ?? ""}" gate`)}
          onClick={() => void run("plan.requestGate", { planId: plan.id, stage: stages.current })}
        >
          Request gate
        </button>
        <button
          type="button"
          className="sb-btn primary"
          disabled={!can("plan.passGate") || !gateOpen || (stages.current === "brief" && scriptWaiting)}
          title={why("plan.passGate", stages.current === "brief" && scriptWaiting ? "The brief gate passes when a person confirms the script (below)." : `Pass the "${current?.label ?? ""}" gate: your yes, recorded`)}
          onClick={() => current && void passGate(plan.id, current.id, current.label, current.blockers)}
        >
          Pass gate
        </button>
      </div>
      {scriptWaiting ? (
        <div className="sb-head-row sb-script">
          <span className="sb-script-text" title={plan.script.firstLine}>
            {`Script: ${plan.script.source} — “${plan.script.firstLine}”`}
          </span>
          <button
            type="button"
            className="sb-btn primary"
            disabled={!can("plan.confirmScript")}
            title={why("plan.confirmScript", "Confirm this is the script: the brief gate passes and the plan may be made")}
            onClick={() => void run("plan.confirmScript", { planId: plan.id })}
          >
            This is the script
          </button>
        </div>
      ) : null}
    </header>
  );
}
