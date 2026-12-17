/**
 * The checks column of a slot row and the popover a chip opens.
 *
 * A chip per verdict of the selected take of the row (else of the newest take
 * of each part that arrived): ✓ PASS, ✗ FAIL, ? UNSURE, – NOT CHECKED. A check
 * the playbook names for the part with no verdict on an arrived take is a "–"
 * chip — never a pass. With the verify plugin off the column is one muted
 * line. A click opens the popover: the summary, the evidence (its values, and
 * its picture — a file on disk read through the media layer as a file
 * handle) and what the check did not look at.
 */
import { useMemo } from "react";
import type { CheckAnswer, Take, Verdict } from "../../../kernel/protocol/harness";
import { useMediaUrl } from "../../../media/useMediaUrl";
import { chipsOf, PART_LABEL, ROW_TEMPLATE, type Selection, type SlotRow } from "./derive";
import { closePopover, openPopover, useStoryboard } from "./storyboardStore";
import { expectsOf, verdictOfTake, type TakeExpect } from "../verdicts";

export const ANSWER_GLYPH: Record<CheckAnswer, string> = { PASS: "✓", FAIL: "✗", UNSURE: "?", NOT_CHECKED: "–" };
export const ANSWER_WORD: Record<CheckAnswer, string> = { PASS: "passed", FAIL: "failed", UNSURE: "unsure", NOT_CHECKED: "not checked" };

export function CheckChips({ row, selection, checksOn, note }: { row: SlotRow; selection: Selection | null; checksOn: boolean; note: string }) {
  const chips = checksOn ? chipsOf(row, selection) : [];
  const max = ROW_TEMPLATE.maxChips;
  return (
    <div className="sb-col sb-checks">
      <div className="sb-h">Checks</div>
      {!checksOn ? (
        <div className="sb-none">{note || "checks: the verify plugin is off"}</div>
      ) : chips.length === 0 ? (
        <div className="sb-none">none for this take</div>
      ) : (
        chips.slice(0, max).map((c) => (
          <button
            key={`${c.takeId}:${c.checkId}`}
            type="button"
            className="sb-chip"
            data-answer={c.answer}
            title={`${PART_LABEL[c.part]} take ${c.n} · ${c.checkId}: ${ANSWER_WORD[c.answer]}${c.verdict ? ` — ${c.verdict.summary}` : " (no verdict yet)"}`}
            onClick={(e) => {
              e.stopPropagation();
              openPopover({ takeId: c.takeId, checkId: c.checkId, x: e.clientX, y: e.clientY });
            }}
          >
            {`${ANSWER_GLYPH[c.answer]} ${c.checkId}`}
          </button>
        ))
      )}
      {checksOn && chips.length > max ? <div className="sb-more">+{chips.length - max} more</div> : null}
    </div>
  );
}

function EvidenceLine({ e }: { e: Verdict["evidence"][number] }) {
  const url = useMediaUrl(e.path ? { src: "file", path: e.path } : null);
  return (
    <div className="sb-ev">
      <span>{e.label}</span>
      {e.value ? <b>{e.value}</b> : null}
      {url ? <img src={url} alt={e.label} draggable={false} /> : e.path ? <small>{e.path}</small> : null}
    </div>
  );
}

/** the latest verdict of a check on a take — never one on another file than the take's own copy, nor one judged against
 *  other expectations than the plan's for it today (verdicts.ts) */
function latestVerdict(verdicts: readonly Verdict[] | null, take: Take | undefined, expected: TakeExpect | undefined, takeId: string, checkId: string): Verdict | null {
  let hit: Verdict | null = null;
  for (const v of verdicts ?? []) if (v.takeId === takeId && v.checkId === checkId && !v.exampleId && verdictOfTake(v, take, expected) && (!hit || v.at >= hit.at)) hit = v;
  return hit;
}

const POP_W = 360;

/** the one check popover of the view (closed by its ×, a click outside, or Esc on the Storyboard) */
export function CheckPopoverView() {
  const pop = useStoryboard((s) => s.popover);
  const verdicts = useStoryboard((s) => s.verdicts);
  const takes = useStoryboard((s) => s.takes);
  const plan = useStoryboard((s) => s.plan);
  const marks = useStoryboard((s) => s.marks);
  const v = useMemo(
    () => (pop ? latestVerdict(verdicts, takes.find((t) => t.id === pop.takeId), plan ? expectsOf(plan, takes, marks).get(pop.takeId) : undefined, pop.takeId, pop.checkId) : null),
    [pop, verdicts, takes, plan, marks],
  );
  if (!pop) return null;
  const answer: CheckAnswer = v?.answer ?? "NOT_CHECKED";
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(pop.x + 8, vw - POP_W - 8));
  const top = Math.max(8, Math.min(pop.y + 8, vh - 340));
  return (
    <>
      <div className="sb-pop-veil" onPointerDown={closePopover} />
      <div className="sb-pop" role="dialog" aria-label={`Check ${pop.checkId}`} style={{ left, top, width: POP_W }}>
        <div className="sb-pop-head">
          <b data-answer={answer}>{`${ANSWER_GLYPH[answer]} ${ANSWER_WORD[answer]}`}</b>
          <span>{`${pop.checkId}${v ? ` v${v.checkVersion}` : ""}`}</span>
          <button type="button" className="sb-x" title="Close (Esc)" onClick={closePopover}>
            ×
          </button>
        </div>
        <p className="sb-pop-sum">{v ? v.summary : "No verdict yet: this check has not run on this take. It counts as not checked, never as passed."}</p>
        {v && v.evidence.length > 0 ? (
          <div className="sb-pop-ev">
            {v.evidence.map((e, i) => (
              <EvidenceLine key={i} e={e} />
            ))}
          </div>
        ) : null}
        {v && v.notCovered.length > 0 ? <p className="sb-pop-nc">{`Not covered: ${v.notCovered.join("; ")}`}</p> : null}
        {v ? <p className="sb-pop-at">{new Date(v.at).toLocaleString()}</p> : null}
      </div>
    </>
  );
}
