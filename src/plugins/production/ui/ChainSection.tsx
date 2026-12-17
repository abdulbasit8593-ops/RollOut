/**
 * The Inspector's "From the plan" section (FR-CMP-04), on every card the plan drew (its data carries
 * `planId`). It says why the card looks the way it does:
 *   a take       `plan.takeChain`: what the slot wants, the prompt and model, the references (and whether the
 *                take used each), the start frame, the rules in force, the checks that ran and did not run,
 *                the decisions and notes
 *   a reference  `plan.get`: its role, and the slot it feeds
 *   a generator  `plan.get`: the slot and the part it makes (its prompt and model are the card's own)
 * and offers "Open in Storyboard" (the Storyboard opens on that slot and take). It reads through the same
 * commands an agent uses (source "ui") and reads again when the plan changes (the plan feed) or the card does.
 */
import "./chain.css";
import { useEffect, useState, type ReactNode } from "react";
import { dispatch } from "../../../kernel/commands/bus";
import { hasCommand, run } from "../../../commands/ui";
import type { PartKind, Plan } from "../../../kernel/protocol/harness";
import { useNodeData } from "../../../state/useCanvasIndex";
import type { TakeChain } from "../chain";
import { manifest } from "../manifest";
import { ANSWER_GLYPH } from "./CheckChips";
import { usePlanFeed } from "./feed";
import { loadPlans, revealInStoryboard } from "./storyboardStore";

/** the Storyboard's tab id, read from the manifest (never spelled — C20) */
const TAB_ID = manifest.contributes.tabs![0].id;

/** the keys a card drawn from the plan carries (canvas/build.ts) */
interface PlanCard {
  planId?: unknown;
  slotId?: unknown;
  takeId?: unknown;
  refId?: unknown;
  role?: unknown;
  part?: unknown;
}

type Answer = { kind: "chain"; chain: TakeChain & { unavailable: string[] } } | { kind: "plan"; plan: Plan } | { kind: "fault"; message: string };

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const when = (at: number): string => new Date(at).toLocaleString();
const WHO: Record<string, string> = { person: "a person", agent: "an agent", trust: "trust", kit: "the kit" };

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <em>{label}</em>
      {children}
    </div>
  );
}

function SlotFacts({ id, kind, words, idea, why }: { id: string; kind: string; words: string; idea: string; why: string }) {
  return (
    <div className="meta-facts plan-chain-facts">
      <Fact label="Slot">{`${id} · ${kind}`}</Fact>
      {words ? <Fact label="Words">{`“${words}”`}</Fact> : null}
      {idea ? <Fact label="Want">{idea}</Fact> : null}
      {why ? <Fact label="Why">{why}</Fact> : null}
    </div>
  );
}

function ChainView({ chain }: { chain: TakeChain & { unavailable: string[] } }) {
  const t = chain.take;
  const cost = t.cost ? `${t.cost.amount ?? "?"} ${t.cost.unit}${t.cost.simulated ? " (simulated)" : ""}` : null;
  return (
    <>
      <SlotFacts {...chain.slot} />
      <div className="meta-facts plan-chain-facts">
        <Fact label="Take">{`${chain.part} ${t.n} · ${t.source}${t.runId ? ` · run ${t.runId}` : ""}`}</Fact>
        <Fact label="Model">{t.model ?? "—"}</Fact>
        {cost ? <Fact label="Cost">{cost}</Fact> : null}
      </div>
      <label className="meta-label">Prompt</label>
      <div className="insp-prompt">{t.prompt?.trim() ? t.prompt : <span className="lib-note">(no prompt recorded)</span>}</div>
      <label className="meta-label">Built from</label>
      {chain.references.length === 0 && !chain.startFrame ? <div className="lib-note">No references.</div> : null}
      <ul className="plan-chain-list">
        {chain.references.map((r) => (
          <li key={r.id} data-used={r.used ? "" : undefined}>
            {`${r.name} · ${r.role}`}
            <small>{r.used ? "used" : "not recorded as used"}</small>
          </li>
        ))}
        {chain.startFrame ? (
          <li data-used="">
            {`start frame ${chain.startFrame.takeId}`}
            <small>{chain.startFrame.approved ? "approved" : "picked, not approved"}</small>
          </li>
        ) : null}
      </ul>
      <label className="meta-label">Rules in force</label>
      {chain.rulesInForce.length === 0 ? (
        <div className="lib-note">None.</div>
      ) : (
        <ul className="plan-chain-list">
          {chain.rulesInForce.map((r) => (
            <li key={r.id}>
              {r.title}
              <small>{r.binding}</small>
            </li>
          ))}
        </ul>
      )}
      <label className="meta-label">Checks</label>
      {chain.checksRan.length === 0 && chain.checksNotRun.length === 0 ? <div className="lib-note">No check is named for this part.</div> : null}
      <ul className="plan-chain-list">
        {chain.checksRan.map((c) => (
          <li key={c.checkId} className="plan-chain-check" data-answer={c.answer} title={c.summary}>
            {`${ANSWER_GLYPH[c.answer]} ${c.checkId}`}
            <small>{c.summary}</small>
          </li>
        ))}
        {chain.checksNotRun.map((c) => (
          <li key={c.checkId} className="plan-chain-check" data-answer="NOT_CHECKED" title={c.why}>
            {`${ANSWER_GLYPH.NOT_CHECKED} ${c.checkId}`}
            <small>{c.why}</small>
          </li>
        ))}
      </ul>
      {chain.notes.length > 0 ? (
        <>
          <label className="meta-label">Decisions and notes</label>
          <ul className="plan-chain-list">
            {chain.notes.map((n, i) => (
              <li key={`${n.at}:${i}`}>
                {`${n.kind} · ${WHO[n.by] ?? n.by}`}
                <small>{`${n.note ? `${n.note} · ` : ""}${when(n.at)}`}</small>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {chain.unavailable.length > 0 ? <div className="lib-note">{`Not read: ${chain.unavailable.join("; ")}.`}</div> : null}
    </>
  );
}

function PlanCardView({ plan, card }: { plan: Plan; card: PlanCard }) {
  const slot = plan.slots.find((s) => s.id === card.slotId);
  if (!slot) return <div className="lib-note">{`The plan no longer has the slot ${String(card.slotId)}: build the canvas again.`}</div>;
  const ref = str(card.refId) ? plan.references.find((r) => r.id === card.refId) : undefined;
  return (
    <>
      <SlotFacts id={slot.id} kind={slot.kind} words={slot.words} idea={slot.idea} why={slot.why} />
      <div className="meta-facts plan-chain-facts">
        {ref ? <Fact label="Reference">{`${ref.name} · ${str(card.role) ?? ref.role}`}</Fact> : null}
        {ref?.note ? <Fact label="Note">{ref.note}</Fact> : null}
        {!ref && str(card.part) ? <Fact label="Makes">{`the ${String(card.part)} of this slot`}</Fact> : null}
        <Fact label="Plan">{plan.title}</Fact>
      </div>
    </>
  );
}

export function ChainSection({ nodeId }: { nodeId: string }) {
  const card = useNodeData<PlanCard>(nodeId) ?? {};
  const planId = str(card.planId);
  const takeId = str(card.takeId);
  const feed = usePlanFeed((s) => s.version);
  // an answer is shown only for the card it was read for (another selected card shows "Reading…" until its own arrives)
  const key = takeId ? `take:${takeId}` : planId ? `plan:${planId}` : "";
  const [got, setGot] = useState<{ key: string; answer: Answer } | null>(null);

  useEffect(() => {
    if (!planId) return;
    let live = true;
    const setAnswer = (answer: Answer) => setGot({ key, answer });
    const name = takeId ? "plan.takeChain" : "plan.get";
    if (!hasCommand(name)) {
      setAnswer({ kind: "fault", message: "The plan's commands are not available." });
      return;
    }
    void dispatch(name, takeId ? { takeId } : { planId }, { source: "ui" }).then((r) => {
      if (!live) return;
      if (!r.ok) setAnswer({ kind: "fault", message: r.error.message });
      else if (takeId) setAnswer({ kind: "chain", chain: r.value as TakeChain & { unavailable: string[] } });
      else setAnswer({ kind: "plan", plan: (r.value as { plan: Plan }).plan });
    });
    return () => {
      live = false;
    };
  }, [planId, takeId, key, feed]);

  if (!planId) return null;
  const answer = got?.key === key ? got.answer : null;
  const slotId = str(card.slotId);
  const openInStoryboard = async () => {
    if (!slotId) return;
    await loadPlans(); // the Storyboard learns the open project first (its first read would otherwise reset the selection)
    await revealInStoryboard({ planId, slotId, ...(str(card.part) ? { part: card.part as PartKind } : {}), ...(takeId ? { takeId } : {}) });
    await run("view.set", { view: TAB_ID });
  };
  return (
    <div className="plan-chain">
      {answer === null ? <div className="lib-note">Reading the plan…</div> : null}
      {answer?.kind === "fault" ? <div className="lib-note">{answer.message}</div> : null}
      {answer?.kind === "chain" ? <ChainView chain={answer.chain} /> : null}
      {answer?.kind === "plan" ? <PlanCardView plan={answer.plan} card={card} /> : null}
      <div className="meta-actions">
        <button type="button" className="panel-btn" disabled={!slotId} title="Open the Storyboard on this slot (and take)" onClick={() => void openInStoryboard()}>
          Open in Storyboard
        </button>
      </div>
    </div>
  );
}
