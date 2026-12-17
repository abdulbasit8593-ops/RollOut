/**
 * The Storyboard tab: the plan of record of one ad, on one screen.
 *
 *   the head      which plan, its stages, trust, spend, the gates, the script gate (PlanHeader)
 *   the strip     the ad to scale: a lane per hook and one Body lane (AdStrip, FR-PLN-06)
 *   the filters   All · To review · Redo · Approved · In progress · Check flags, and the search (FilterBar)
 *   the rows      one per slot in script order, grouped by the playbook's groups (SlotRow, FR-PLN-05)
 *   the player    ONE MediaView for the selected take, and what made it (Player)
 *
 * The rows are WINDOWED in house (windowing.ts): every row has a fixed height,
 * the scroll position picks the rows on screen plus four on each side, and only
 * those mount — a 400-slot plan mounts at most 14 rows, each inside its element
 * budget (NFR-PERF-03). The view re-renders when the window's rows change,
 * never per scroll frame, and subscribes to no per-frame value.
 *
 * Its data is the store's (storyboardStore.ts — read through the same commands
 * an agent uses); its keys are the `plan.storyboard` surface's (surface.ts —
 * the root carries `data-surface`); its buttons dispatch as the person. An
 * empty project offers two big actions: import a finished kit, start a plan.
 */
import "./storyboard.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hasCommand } from "../../../commands/ui";
import { useApp } from "../../../state/appStore";
import { slotKindOf } from "../../../kernel/protocol/harness";
import { manifest } from "../manifest";
import { STORYBOARD_SURFACE } from "../surface";
import { setActivePlan } from "../planHistory";
import { useLiveSlots } from "../liveSlots";
import { usePlanFeed } from "./feed";
import { loadPlans, select, setShownRows, storyboardMounted, toggleGroup, useStoryboard } from "./storyboardStore";
import { aspectOf, buildRows, countsOf, defaultSelection, filterRows, flatRows, GROUP_HEIGHT, reviewByStage, searchRows, stageView, stripOf, type RowGroup, type SlotRow } from "./derive";
import { prefixSums, revealScroll, visibleRange } from "./windowing";
import { PlanHeader, PlanMakers } from "./PlanHeader";
import { AdStrip } from "./AdStrip";
import { FilterBar } from "./FilterBar";
import { SlotRowView } from "./SlotRow";
import { Player } from "./Player";
import { CheckPopoverView } from "./CheckChips";
import { openImportKitDialog } from "./ImportKitDialog";
import { openNewPlanDialog } from "./NewPlanDialog";

/** the Storyboard's tab id, read from the manifest (never spelled as a literal — C20) */
const TAB_ID = manifest.contributes.tabs![0].id;

type Item = { kind: "group"; id: string; label: string; count: number; collapsed: boolean } | { kind: "row"; row: SlotRow };

/** the windowed list: a header per group, then its rows unless the group is folded */
function itemsOf(groups: readonly RowGroup[], collapsed: Readonly<Record<string, boolean>>): Item[] {
  const out: Item[] = [];
  for (const g of groups) {
    const folded = collapsed[g.id] === true;
    out.push({ kind: "group", id: g.id, label: g.label, count: g.rows.length, collapsed: folded });
    if (!folded) for (const row of g.rows) out.push({ kind: "row", row });
  }
  return out;
}

function EmptyProject({ hiddenArchived }: { hiddenArchived: number }) {
  return (
    <div className="sb-empty">
      <h2>No plan in this project yet</h2>
      <p>A plan of record holds one ad: its script, the slots that cover it, every take and every decision.</p>
      <div className="sb-empty-acts">
        <button type="button" className="sb-big" disabled={!hasCommand("plan.importKit")} onClick={() => openImportKitDialog()}>
          <b>Import a finished kit</b>
          <span>Read a finished ad's folder as a read-only plan, with its takes and marks.</span>
        </button>
        <button type="button" className="sb-big" disabled={!hasCommand("plan.create")} onClick={() => openNewPlanDialog()}>
          <b>Start a new plan</b>
          <span>Choose a playbook and give it the script; a person confirms the script first.</span>
        </button>
      </div>
      {hiddenArchived > 0 ? <p className="sb-none">{`${hiddenArchived} archived plan${hiddenArchived === 1 ? " is" : "s are"} hidden.`}</p> : null}
    </div>
  );
}

export function StoryboardView() {
  const feed = usePlanFeed((s) => s.version);
  const plans = useStoryboard((s) => s.plans);
  const hiddenArchived = useStoryboard((s) => s.hiddenArchived);
  const planId = useStoryboard((s) => s.planId);
  const plan = useStoryboard((s) => s.plan);
  const takes = useStoryboard((s) => s.takes);
  const marks = useStoryboard((s) => s.marks);
  const verdicts = useStoryboard((s) => s.verdicts);
  const checksNote = useStoryboard((s) => s.checksNote);
  const spend = useStoryboard((s) => s.spend);
  const filter = useStoryboard((s) => s.filter);
  const query = useStoryboard((s) => s.query);
  const selection = useStoryboard((s) => s.selection);
  const collapsed = useStoryboard((s) => s.collapsed);
  const loading = useStoryboard((s) => s.loading);
  const error = useStoryboard((s) => s.error);
  const onTab = useApp((s) => s.view === TAB_ID);
  const liveSlots = useLiveSlots(planId);

  useEffect(() => storyboardMounted(), []);
  // Ctrl+Z on the Storyboard undoes THIS plan's edits (planHistory's active plan)
  useEffect(() => {
    setActivePlan(onTab ? planId : null);
    return () => setActivePlan(null);
  }, [planId, onTab]);
  useEffect(() => {
    void loadPlans(); // the plan list (and the current plan) again whenever the plan feed moves
  }, [feed]);

  // ── the derived model (pure, memoised on the data — derive.ts) ──
  const built = useMemo(() => (plan ? buildRows(plan, takes, marks, verdicts, liveSlots) : []), [plan, takes, marks, verdicts, liveSlots]);
  const matched = useMemo(() => searchRows(built, query), [built, query]);
  const counts = useMemo(() => countsOf(flatRows(matched)), [matched]);
  const groups = useMemo(() => filterRows(matched, filter), [matched, filter]);
  const items = useMemo(() => itemsOf(groups, collapsed), [groups, collapsed]);
  const heights = useMemo(() => items.map((it) => (it.kind === "group" ? GROUP_HEIGHT : it.row.height)), [items]);
  const offsets = useMemo(() => prefixSums(heights), [heights]);
  const shown = useMemo(() => items.flatMap((it) => (it.kind === "row" ? [it.row] : [])), [items]);
  const strip = useMemo(() => (plan ? stripOf(plan, takes, marks, liveSlots) : null), [plan, takes, marks, liveSlots]);
  const stages = useMemo(() => (plan ? stageView(plan, takes, marks) : null), [plan, takes, marks]);
  const review = useMemo(() => reviewByStage(flatRows(built)), [built]);
  const aspect = useMemo(() => aspectOf(plan?.playbook.frozen.format.aspect), [plan]);
  const selectedRow = useMemo(() => (selection ? (flatRows(built).find((r) => r.id === selection.slotId) ?? null) : null), [built, selection]);
  const kindLabel = useCallback((id: string) => (plan ? (slotKindOf(plan.playbook.frozen, id)?.label ?? id) : id), [plan]);

  // the keys walk the rows SHOWN (filtered, searched, not folded)
  useEffect(() => setShownRows(shown), [shown]);
  useEffect(() => () => setShownRows([]), []);

  // ── the window: computed in render from the scroll position; a scroll re-renders only when the rows on screen change ──
  const scroller = useRef<HTMLDivElement | null>(null);
  const viewport = useRef({ top: 0, height: 800 });
  const [, setTick] = useState(0);
  const range = visibleRange(viewport.current.top, viewport.current.height, heights);
  const live = useRef({ range, heights, items, offsets, shown, built });
  live.current = { range, heights, items, offsets, shown, built };
  const remeasure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    viewport.current = { top: el.scrollTop, height: el.clientHeight || viewport.current.height };
    const r = visibleRange(viewport.current.top, viewport.current.height, live.current.heights);
    if (r[0] !== live.current.range[0] || r[1] !== live.current.range[1]) setTick((t) => t + 1);
  }, []);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scroller.current = el;
      setScrollEl(el);
      if (el) remeasure();
    },
    [remeasure],
  );
  useEffect(() => {
    if (!scrollEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => remeasure());
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [scrollEl, remeasure]);
  // a new plan starts at its top
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollTop !== 0) el.scrollTop = 0;
    viewport.current = { ...viewport.current, top: 0 };
  }, [planId]);

  // a slot selected by a key or the strip scrolls into view — once per selected slot, never again on a reload
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    const id = selection?.slotId ?? null;
    if (!id) {
      revealed.current = null;
      return;
    }
    const el = scroller.current;
    if (id === revealed.current || !el) return;
    const i = items.findIndex((it) => it.kind === "row" && it.row.id === id);
    if (i < 0) return; // not shown (yet): tried again when the rows change
    revealed.current = id;
    const to = revealScroll(offsets[i], heights[i], el.scrollTop, el.clientHeight);
    if (to !== null) el.scrollTop = to; // the scroll event re-windows
  }, [selection?.slotId, items, offsets, heights]);

  // the strip: a bar selects its slot (a slot hidden by the filter, the search or a folded group is shown again)
  const pickSlot = useCallback((slotId: string) => {
    const row = flatRows(live.current.built).find((r) => r.id === slotId);
    if (!row) return;
    const s = useStoryboard.getState();
    if (!live.current.shown.some((r) => r.id === slotId)) useStoryboard.setState({ filter: "all", query: "", collapsed: { ...s.collapsed, [row.group]: false } });
    select(s.selection?.slotId === slotId ? s.selection : defaultSelection(row));
  }, []);

  const head = (
    <header className="sb-head">
      <div className="sb-head-row">
        <span className="sb-title">Storyboard</span>
        <span className="sb-grow" />
        <PlanMakers />
      </div>
    </header>
  );

  let body: React.ReactNode;
  if (plans === null || (planId !== null && !plan)) {
    body = (
      <>
        {head}
        <div className="sb-empty">{error ? <p className="sb-fault">{error}</p> : <p className="sb-none">{loading ?? "Reading the plans…"}</p>}</div>
      </>
    );
  } else if (!plan || !stages) {
    body = (
      <>
        {head}
        {error ? <p className="sb-fault sb-banner">{error}</p> : null}
        <EmptyProject hiddenArchived={hiddenArchived} />
      </>
    );
  } else {
    body = (
      <>
        <PlanHeader plan={plan} plans={plans} stages={stages} review={review} spend={spend} />
        {strip ? <AdStrip strip={strip} selectedSlotId={selection?.slotId ?? null} kindLabel={kindLabel} onPick={pickSlot} /> : null}
        <FilterBar counts={counts} filter={filter} query={query} />
        {loading ? <div className="sb-none sb-banner">{loading}</div> : null}
        {error ? <div className="sb-fault sb-banner">{error}</div> : null}
        <div className="sb-main">
          <div className="sb-list" ref={setScroller} onScroll={remeasure}>
            {items.length === 0 ? (
              <div className="sb-none sb-list-empty">{plan.slots.length === 0 ? "This plan has no slots yet: an agent proposes them (plan.propose) once the script is confirmed." : "No slot matches this filter and search."}</div>
            ) : (
              <div className="sb-list-inner" style={{ height: offsets[items.length] }}>
                {items.slice(range[0], range[1]).map((it, k) => {
                  const i = range[0] + k;
                  return it.kind === "group" ? (
                    <button key={`g:${it.id}`} type="button" className="sb-group" data-folded={it.collapsed ? "" : undefined} style={{ top: offsets[i], height: GROUP_HEIGHT }} aria-expanded={!it.collapsed} onClick={() => toggleGroup(it.id)}>
                      {`${it.label} · ${it.count} ${it.count === 1 ? "slot" : "slots"}${it.collapsed ? " — folded, click to open" : ""}`}
                    </button>
                  ) : (
                    <SlotRowView key={it.row.id} row={it.row} top={offsets[i]} selection={selection?.slotId === it.row.id ? selection : null} checksOn={verdicts !== null} checksNote={checksNote} aspect={aspect} />
                  );
                })}
              </div>
            )}
          </div>
          <Player plan={plan} row={selectedRow} selection={selection} onTab={onTab} />
        </div>
        <CheckPopoverView />
      </>
    );
  }
  return (
    <div className="sb" data-surface={STORYBOARD_SURFACE}>
      {body}
    </div>
  );
}
