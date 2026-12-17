/**
 * The Storyboard tab's state. A tab component unmounts on every tab switch, so
 * what must outlive it lives here: the open project's plans and the CURRENT
 * plan (also kept per project in localStorage, `bcv:storyboard:<projectId>`),
 * the loaded plan with its takes, marks, verdicts and spend totals, the filter,
 * the search, the selection `{ slotId, part?, takeId? }`, the collapsed groups,
 * the open check popover and what is being read.
 *
 * Everything is READ through the same commands an agent uses — `plan.list`,
 * `plan.get` (paged until `next` is null), `check.verdicts` (paged),
 * `spend.list` — as the UI (source "ui"). Nothing here writes the plan: every
 * change is a command that a button or a key dispatches.
 *
 * When it reloads:
 * - the plan feed (`usePlanFeed`: `plan.changed` and a project switch, wired
 *   in activate) makes the mounted view read the plan LIST again;
 * - `armStoryboardFeed` (activate) reloads the OPEN plan on its own
 *   `plan.changed`, its verdicts on `check.verdict` and the spend totals on
 *   `spend.changed` — a burst is coalesced into one read, and nothing is read
 *   while the tab is not mounted (it reads once on its next mount).
 * An answer that arrives after a newer read started is dropped (a token).
 */
import { create } from "zustand";
import { dispatch } from "../../../kernel/commands/bus";
import type { PluginContext } from "../../../kernel/plugins/context";
import { slotKindOf, type Mark, type Page, type PartKind, type Plan, type Take, type Verdict } from "../../../kernel/protocol/harness";
import { hasCommand } from "../../../commands/ui";
import { setActivePlan } from "../planHistory";
import { PLAN_CHANGED, type PlanChangedPayload } from "../repo";
import type { PlanSummary } from "../summaries";
import { defaultCollapsed, type FilterId, type Selection, type SlotRow } from "./derive";

/** takes / marks / verdicts per page read */
const PAGE = 500;
/** a burst of events (a check run answers many verdicts) becomes one read this long after its first event */
const RELOAD_MS = 250;
/** the commands the Storyboard's keys answer with (their keyboard failures are toasted while the tab shows) */
export const KEY_COMMANDS: ReadonlySet<string> = new Set(["plan.approve", "plan.pick", "plan.redo", "plan.showTake"]);

export const storedPlanKey = (projectId: string): string => `bcv:storyboard:${projectId}`;

export interface SpendTotals {
  approved: number;
  used: number;
  held: number;
  remaining: number;
}

export interface CheckPopover {
  takeId: string;
  checkId: string;
  /** where it was opened (client px) */
  x: number;
  y: number;
}

export interface StoryboardState {
  projectId: string | null;
  /** the open project's plans (plan.list); null = not read yet */
  plans: PlanSummary[] | null;
  hiddenArchived: number;
  planId: string | null;
  plan: Plan | null;
  takes: Take[];
  marks: Mark[];
  /** null = no verdicts to show (see `checksNote`) */
  verdicts: Verdict[] | null;
  /** why there are no verdicts: the verify plugin is off, or they could not be read */
  checksNote: string;
  /** spend.list's totals for the plan; null = unknown */
  spend: SpendTotals | null;
  /** what is being read, in words; null = nothing */
  loading: string | null;
  error: string | null;
  filter: FilterId;
  query: string;
  selection: Selection | null;
  /** group id → collapsed */
  collapsed: Record<string, boolean>;
  popover: CheckPopover | null;
  /** the player's sound (a b-roll is silent; an avatar line is not) */
  muted: boolean;
}

const NO_PLAN = {
  plan: null,
  takes: [] as Take[],
  marks: [] as Mark[],
  verdicts: null,
  checksNote: "",
  spend: null,
  selection: null,
  popover: null,
  collapsed: {} as Record<string, boolean>,
};

export const useStoryboard = create<StoryboardState>(() => ({
  projectId: null,
  plans: null,
  hiddenArchived: 0,
  planId: null,
  ...NO_PLAN,
  loading: null,
  error: null,
  filter: "all",
  query: "",
  muted: true,
}));

// ── view state (no command: what the person looks at, never what the plan says) ──

export const setFilter = (filter: FilterId): void => useStoryboard.setState({ filter });
export const setQuery = (query: string): void => useStoryboard.setState({ query });
export const select = (selection: Selection | null): void => useStoryboard.setState({ selection });
export const setMuted = (muted: boolean): void => useStoryboard.setState({ muted });
export const toggleGroup = (groupId: string): void => useStoryboard.setState((s) => ({ collapsed: { ...s.collapsed, [groupId]: !s.collapsed[groupId] } }));
export const openPopover = (popover: CheckPopover): void => useStoryboard.setState({ popover });
export const closePopover = (): void => useStoryboard.setState({ popover: null });

// ── module handles the key surface acts on (nothing renders from them) ──

let shown: readonly SlotRow[] = [];
/** the rows the view shows now (filtered, searched, not collapsed) — what ↓ / ↑ walk */
export function setShownRows(rows: readonly SlotRow[]): void {
  shown = rows;
}
export const shownRows = (): readonly SlotRow[] => shown;

export interface SearchFieldLike {
  focus(): void;
  select(): void;
  isConnected?: boolean;
}
let searchField: SearchFieldLike | null = null;
/** the mounted search field (the view sets it on mount, clears it on unmount) — what `/` focuses */
export function setSearchField(next: SearchFieldLike | null, prev?: SearchFieldLike | null): void {
  if (next) searchField = next;
  else if (!prev || searchField === prev) searchField = null;
}
export const hasSearchField = (): boolean => !!searchField && searchField.isConnected !== false;
export function focusSearch(): void {
  if (!searchField || searchField.isConnected === false) return;
  searchField.focus();
  searchField.select();
}

// ── reading ──────────────────────────────────────────────────────────────

let projectOf: () => string | null = () => null;
let listToken = 0;
let planToken = 0;
let mounted = 0;
const pending = new Set<"plan" | "verdicts" | "spend">();
let timer: ReturnType<typeof setTimeout> | null = null;

class ReadError extends Error {}

async function read<T>(name: string, params: unknown): Promise<T> {
  const r = await dispatch(name, params, { source: "ui" });
  if (!r.ok) throw new ReadError(r.error.message);
  return r.value as T;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function readStored(projectId: string): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(storedPlanKey(projectId));
  } catch {
    return null;
  }
}

function writeStored(projectId: string, planId: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (planId) localStorage.setItem(storedPlanKey(projectId), planId);
    else localStorage.removeItem(storedPlanKey(projectId));
  } catch {
    /* a full or missing storage only forgets the choice */
  }
}

/** every verdict of the plan, page by page; null when the verify plugin is off */
async function readVerdicts(planId: string): Promise<{ verdicts: Verdict[] | null; checksNote: string }> {
  if (!hasCommand("check.verdicts")) return { verdicts: null, checksNote: "checks: the verify plugin is off" };
  try {
    const out: Verdict[] = [];
    for (let offset = 0; ; ) {
      const page = await read<Page<Verdict>>("check.verdicts", { planId, offset, limit: PAGE });
      out.push(...page.items);
      if (!page.next) return { verdicts: out, checksNote: "" };
      offset = page.next.offset;
    }
  } catch (e) {
    return { verdicts: null, checksNote: `checks: could not be read (${messageOf(e)})` };
  }
}

async function readSpend(planId: string): Promise<SpendTotals | null> {
  if (!hasCommand("spend.list")) return null;
  try {
    const r = await read<SpendTotals>("spend.list", { planId });
    return { approved: r.approved, used: r.used, held: r.held, remaining: r.remaining };
  } catch {
    return null;
  }
}

/** a selection that still names a slot of the plan (a take that is gone leaves the slot selected) */
function stillValid(sel: Selection | null, plan: Plan, takes: readonly Take[]): Selection | null {
  if (!sel || !plan.slots.some((s) => s.id === sel.slotId)) return null;
  if (sel.takeId && !takes.some((t) => t.id === sel.takeId)) return { slotId: sel.slotId };
  return sel;
}

/** read one plan whole: plan.get with its takes and marks, page by page, then its verdicts and spend */
async function loadPlan(planId: string, fresh: boolean): Promise<void> {
  const my = ++planToken;
  if (fresh) useStoryboard.setState({ loading: "Reading the plan…", error: null });
  try {
    const takes = new Map<string, Take>();
    const marks = new Map<string, Mark>();
    let plan: Plan | null = null;
    let include: ("takes" | "marks")[] = ["takes", "marks"];
    for (let offset = 0; ; ) {
      const r = await read<{ plan: Plan; takes?: Page<Take>; marks?: Page<Mark> }>("plan.get", { planId, include, offset, limit: PAGE });
      if (my !== planToken) return;
      plan = r.plan;
      for (const t of r.takes?.items ?? []) takes.set(t.id, t);
      for (const m of r.marks?.items ?? []) marks.set(m.id, m);
      const next = r.takes?.next ?? r.marks?.next ?? null;
      if (!next) break;
      include = [...(r.takes?.next ? (["takes"] as const) : []), ...(r.marks?.next ? (["marks"] as const) : [])];
      offset = next.offset;
      if (fresh) useStoryboard.setState({ loading: `Reading the plan… ${takes.size} of ${r.takes?.total ?? takes.size} takes` });
    }
    const [checks, spend] = await Promise.all([readVerdicts(planId), readSpend(planId)]);
    if (my !== planToken || !plan) return;
    const takeList = [...takes.values()];
    const s = useStoryboard.getState();
    useStoryboard.setState({
      plan,
      takes: takeList,
      marks: [...marks.values()],
      verdicts: checks.verdicts,
      checksNote: checks.checksNote,
      spend,
      loading: null,
      error: null,
      selection: stillValid(s.selection, plan, takeList),
      ...(fresh ? { collapsed: defaultCollapsed(plan) } : {}),
    });
  } catch (e) {
    if (my === planToken) useStoryboard.setState({ loading: null, error: messageOf(e) });
  }
}

/** make a plan the current one (kept for the project) and read it; null = none */
export async function openPlan(planId: string | null): Promise<void> {
  const s = useStoryboard.getState();
  if (s.projectId) writeStored(s.projectId, planId);
  setActivePlan(planId); // Ctrl+Z means the plan the Storyboard shows
  const changed = planId !== s.planId || !s.plan;
  if (planId !== s.planId) useStoryboard.setState({ planId, ...NO_PLAN });
  if (!planId) {
    planToken++;
    useStoryboard.setState({ loading: null });
    return;
  }
  await loadPlan(planId, changed);
}

/** read the open project's plans (plan.list) and keep a current one: the one open, else the project's remembered one, else the most recently changed */
export async function loadPlans(): Promise<void> {
  const projectId = projectOf();
  const my = ++listToken;
  if (projectId !== useStoryboard.getState().projectId) {
    planToken++; // an answer about the old project is dropped
    setActivePlan(null);
    useStoryboard.setState({ projectId, plans: null, hiddenArchived: 0, planId: null, ...NO_PLAN, error: null });
  }
  if (!projectId) {
    useStoryboard.setState({ plans: [], loading: null });
    return;
  }
  if (useStoryboard.getState().plans === null) useStoryboard.setState({ loading: "Reading the plans…" });
  try {
    const r = await read<{ plans: PlanSummary[]; hiddenArchived: number }>("plan.list", {});
    if (my !== listToken) return;
    const s = useStoryboard.getState();
    const remembered = readStored(projectId);
    const pick = r.plans.find((p) => p.id === s.planId)?.id ?? r.plans.find((p) => p.id === remembered)?.id ?? r.plans[0]?.id ?? null;
    useStoryboard.setState({ plans: r.plans, hiddenArchived: r.hiddenArchived, loading: s.loading === "Reading the plans…" ? null : s.loading, error: null });
    if (pick !== s.planId || (pick !== null && !s.plan)) await openPlan(pick);
  } catch (e) {
    if (my === listToken) useStoryboard.setState({ loading: null, error: messageOf(e) });
  }
}

async function flushReloads(): Promise<void> {
  timer = null;
  const planId = useStoryboard.getState().planId;
  const what = new Set(pending);
  pending.clear();
  if (!planId) return;
  if (what.has("plan")) return loadPlan(planId, false); // reads the verdicts and the spend too
  const my = planToken;
  const [checks, spend] = await Promise.all([what.has("verdicts") ? readVerdicts(planId) : null, what.has("spend") ? readSpend(planId) : undefined]);
  if (my !== planToken || useStoryboard.getState().planId !== planId) return;
  useStoryboard.setState({ ...(checks ? { verdicts: checks.verdicts, checksNote: checks.checksNote } : {}), ...(spend !== undefined ? { spend } : {}) });
}

function schedule(what: "plan" | "verdicts" | "spend"): void {
  pending.add(what);
  if (mounted > 0 && !timer) timer = setTimeout(() => void flushReloads(), RELOAD_MS);
}

/** the view's mount: what changed while it was away is read now; the returned function is its unmount */
export function storyboardMounted(): () => void {
  mounted++;
  if (pending.size > 0 && !timer) timer = setTimeout(() => void flushReloads(), 0);
  return () => {
    mounted = Math.max(0, mounted - 1);
    if (mounted === 0 && timer) {
      clearTimeout(timer); // the reads wait for the next mount (pending is kept)
      timer = null;
    }
  };
}

/** open the Storyboard's current plan on a slot (and take) — for a button elsewhere in this plugin ("Open in Storyboard"); the caller switches the tab */
export async function revealInStoryboard(o: { planId: string; slotId: string; part?: PartKind; takeId?: string }): Promise<void> {
  if (useStoryboard.getState().planId !== o.planId || !useStoryboard.getState().plan) await openPlan(o.planId);
  const s = useStoryboard.getState();
  if (s.planId !== o.planId || !s.plan) return;
  const slot = s.plan.slots.find((x) => x.id === o.slotId);
  if (!slot) return;
  const group = slotKindOf(s.plan.playbook.frozen, slot.kind)?.group;
  useStoryboard.setState({
    selection: { slotId: o.slotId, ...(o.part ? { part: o.part } : {}), ...(o.takeId ? { takeId: o.takeId } : {}) },
    filter: "all",
    query: "",
    ...(group && s.collapsed[group] ? { collapsed: { ...s.collapsed, [group]: false } } : {}),
  });
}

/**
 * Activation's half (no read happens here): who the open project is, and the
 * events that make the open plan read again. A key's command that fails is
 * toasted like a button's (the router dispatches it without a toast).
 */
export function armStoryboardFeed(ctx: PluginContext): void {
  projectOf = () => ctx.project.current();
  ctx.events.on(PLAN_CHANGED, (e) => {
    const p = e.payload as Partial<PlanChangedPayload> | undefined;
    if (p?.planId && p.planId === useStoryboard.getState().planId) schedule("plan");
  });
  ctx.events.on("check.verdict", (e) => {
    const p = e.payload as { planId?: string } | undefined;
    if (p?.planId && p.planId === useStoryboard.getState().planId) schedule("verdicts");
  });
  ctx.events.on("spend.changed", () => {
    if (useStoryboard.getState().planId) schedule("spend");
  });
  ctx.events.on("command.failed", (e) => {
    const p = e.payload as { name?: string; source?: string; error?: { message?: string } } | undefined;
    if (mounted > 0 && p?.source === "keyboard" && p.name && KEY_COMMANDS.has(p.name) && p.error?.message) ctx.ui.toast(p.error.message, "warn");
  });
}
