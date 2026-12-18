/**
 * The Storyboard tab: visual review board for one production plan.
 *
 *   the head      script summary KPIs (moved from Document tab) + script confirmation when waiting
 *   the strip     collapsible ad timeline overview (FR-PLN-06)
 *   the filters   All · To review · Redo · Approved · In progress, and search (/)
 *   the rows      windowed large-preview scene cards (FR-PLN-05, NFR-PERF-03)
 *   the player    full 9:16 uncropped MediaView + Built from references + review actions
 */
import "./storyboard.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDocs } from "../../../docs/docsStore";
import { kitScriptSummaryOf } from "../../../docs/kitSummary";
import { slotKindOf } from "../../../kernel/protocol/harness";
import { useProjects } from "../../../projects/projectsStore";
import { useApp } from "../../../state/appStore";
import { useLiveSlots } from "../liveSlots";
import { manifest } from "../manifest";
import { setActivePlan } from "../planHistory";
import { STORYBOARD_SURFACE } from "../surface";
import { AdStrip } from "./AdStrip";
import { aspectOf, buildRows, countsOf, defaultSelection, filterRows, flatRows, GROUP_HEIGHT, searchRows, stripOf, type RowGroup, type SlotRow } from "./derive";
import { usePlanFeed } from "./feed";
import { FilterBar } from "./FilterBar";
import { PlanHeader } from "./PlanHeader";
import { Player } from "./Player";
import { SlotRowView } from "./SlotRow";
import { loadPlans, select, setFilter, setShownRows, storyboardMounted, toggleGroup, useStoryboard } from "./storyboardStore";
import { prefixSums, revealScroll, visibleRange } from "./windowing";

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
      <h2>No storyboard yet</h2>
      <p>Import a production kit from the Projects gallery or propose a plan for this project to see its scenes and takes here.</p>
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
  const filter = useStoryboard((s) => s.filter);
  const query = useStoryboard((s) => s.query);
  const selection = useStoryboard((s) => s.selection);
  const collapsed = useStoryboard((s) => s.collapsed);
  const loading = useStoryboard((s) => s.loading);
  const error = useStoryboard((s) => s.error);
  const onTab = useApp((s) => s.view === TAB_ID);
  const liveSlots = useLiveSlots(planId);
  const activeProject = useProjects((s) => s.activeId);
  const docs = useDocs((s) => s.docs);

  const summary = useMemo(() => {
    const pid = plan?.projectId ?? activeProject;
    if (!pid) return null;
    const kit = Object.values(docs).find((d) => d.projectId === pid && d.kit)?.kit;
    return kit ? kitScriptSummaryOf(kit) : null;
  }, [docs, plan?.projectId, activeProject]);

  useEffect(() => storyboardMounted(), []);
  // If the hidden "Check flags" filter was active previously, return to All.
  useEffect(() => {
    if (filter === "flags") setFilter("all");
  }, [filter]);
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
  const groups = useMemo(() => filterRows(matched, filter === "flags" ? "all" : filter), [matched, filter]);
  const items = useMemo(() => itemsOf(groups, collapsed), [groups, collapsed]);
  const heights = useMemo(() => items.map((it) => (it.kind === "group" ? GROUP_HEIGHT : it.row.height)), [items]);
  const offsets = useMemo(() => prefixSums(heights), [heights]);
  const shown = useMemo(() => items.flatMap((it) => (it.kind === "row" ? [it.row] : [])), [items]);
  const strip = useMemo(() => (plan ? stripOf(plan, takes, marks, liveSlots) : null), [plan, takes, marks, liveSlots]);
  const aspect = useMemo(() => aspectOf(plan?.playbook.frozen.format.aspect), [plan]);
  const selectedRow = useMemo(() => (selection ? (flatRows(built).find((r) => r.id === selection.slotId) ?? null) : null), [built, selection]);
  const kindLabel = useCallback((id: string) => (plan ? (slotKindOf(plan.playbook.frozen, id)?.label ?? id) : id), [plan]);

  // Auto-select the first scene with a take once per loaded plan so the preview sidebar is populated immediately.
  const autoPickedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!plan || selection || shown.length === 0) return;
    if (autoPickedFor.current === plan.id) return;
    autoPickedFor.current = plan.id;
    const first = shown.find((r) => r.parts.some((p) => p.takes.some((c) => c.take.status === "arrived"))) ?? shown[0];
    if (first) select(defaultSelection(first));
  }, [plan, selection, shown]);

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

  let body: React.ReactNode;
  if (plans === null || (planId !== null && !plan)) {
    body = (
      <>
        <PlanHeader plan={null} summary={summary} />
        <div className="sb-empty">{error ? <p className="sb-fault">{error}</p> : <p className="sb-none">{loading ?? "Loading storyboard…"}</p>}</div>
      </>
    );
  } else if (!plan) {
    body = (
      <>
        <PlanHeader plan={null} summary={summary} />
        {error ? <p className="sb-fault sb-banner">{error}</p> : null}
        <EmptyProject hiddenArchived={hiddenArchived} />
      </>
    );
  } else {
    body = (
      <>
        <PlanHeader plan={plan} summary={summary} />
        {strip ? <AdStrip strip={strip} selectedSlotId={selection?.slotId ?? null} kindLabel={kindLabel} onPick={pickSlot} /> : null}
        <FilterBar counts={counts} filter={filter === "flags" ? "all" : filter} query={query} />
        {loading ? <div className="sb-none sb-banner">{loading}</div> : null}
        {error ? <div className="sb-fault sb-banner">{error}</div> : null}
        <div className="sb-main">
          <div className="sb-list" ref={setScroller} onScroll={remeasure}>
            {items.length === 0 ? (
              <div className="sb-none sb-list-empty">
                {plan.slots.length === 0 ? "This storyboard has no slots yet." : "No scene matches the current filter and search."}
              </div>
            ) : (
              <div className="sb-list-inner" style={{ height: offsets[items.length] + 20 }}>
                {items.slice(range[0], range[1]).map((it, k) => {
                  const i = range[0] + k;
                  return it.kind === "group" ? (
                    <button
                      key={`g:${it.id}`}
                      type="button"
                      className="sb-group"
                      data-folded={it.collapsed ? "" : undefined}
                      style={{ top: offsets[i], height: GROUP_HEIGHT }}
                      aria-expanded={!it.collapsed}
                      onClick={() => toggleGroup(it.id)}
                    >
                      <span className="sb-group-name">{it.label}</span>
                      <span className="sb-group-cnt">{it.count}</span>
                    </button>
                  ) : (
                    <SlotRowView key={it.row.id} row={it.row} top={offsets[i]} selection={selection?.slotId === it.row.id ? selection : null} aspect={aspect} />
                  );
                })}
              </div>
            )}
          </div>
          <Player plan={plan} row={selectedRow} selection={selection} onTab={onTab} />
        </div>
      </>
    );
  }
  return (
    <div className="sb" data-surface={STORYBOARD_SURFACE}>
      {body}
    </div>
  );
}
