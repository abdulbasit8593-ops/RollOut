/**
 * The Storyboard's derivations — pure: no DOM, no store, no React, so every
 * rule here is a Node test (tests/storyboard.test.ts).
 *
 * - **Rows** (FR-PLN-05): one per slot, in SCRIPT order (the script's section
 *   order, then the slot's `order`), grouped by the playbook's groups. A row
 *   carries the words, what is wanted and why, the references, every take of
 *   every part (badged by its marks) and the verdicts of each take.
 * - **The ad to scale** (FR-PLN-06): a lane per hook and ONE Body lane (body,
 *   CTA and other sections); inside a lane one track per timed slot kind, so
 *   b-rolls over avatar lines never hide them; a bar per timed slot, as wide
 *   as its seconds, coloured by its state (a theme token).
 * - **The filter bar**: the counts, the search and the state filters.
 * - **Selection**: next / previous slot among the rows shown, next / previous
 *   take inside a row, and the take a slot opens on.
 * - **The element budget** (NFR-PERF-03): `rowElementEstimate` counts what a
 *   mounted row draws from the SAME template constants SlotRow renders with,
 *   so a test keeps every row under `ROW_BUDGET`.
 *
 * The part state follows the stage rules (C7). The real `partStateOf` /
 * `stageView` live in stages.ts (built in parallel); the two here are local
 * copies that read the same way.
 */
import { PART_KINDS, slotKindOf, type CheckAnswer, type Mark, type PartKind, type Plan, type RefRole, type Slot, type SlotKind, type Take, type Verdict } from "../../../kernel/protocol/harness";

// ── words ────────────────────────────────────────────────────────────────

/** C7's part states, in no particular order */
export const PART_STATES = ["nothing", "in-progress", "to-review", "picked", "approved", "redo"] as const;
export type PartState = (typeof PART_STATES)[number];

export const STATE_LABEL: Record<PartState, string> = {
  nothing: "nothing yet",
  "in-progress": "in progress",
  "to-review": "to review",
  picked: "picked",
  approved: "approved",
  redo: "redo",
};

/** a state's colour on the strip, the row's dot and the legend: a theme token, never a literal */
export const STATE_COLOR: Record<PartState, string> = {
  nothing: "var(--border-strong)",
  "in-progress": "var(--info)",
  "to-review": "var(--warn)",
  picked: "var(--note)",
  approved: "var(--ok)",
  redo: "var(--danger)",
};

export const PART_LABEL: Record<PartKind, string> = { image: "Image", frame: "Frame", end: "End frame", video: "Video", line: "Line", extra: "Extra" };

export type FilterId = "all" | "review" | "redo" | "approved" | "progress" | "flags";
export const FILTERS: readonly { id: FilterId; label: string }[] = [
  { id: "all", label: "All" },
  { id: "review", label: "To review" },
  { id: "redo", label: "Redo" },
  { id: "approved", label: "Approved" },
  { id: "progress", label: "In progress" },
  { id: "flags", label: "Check flags" },
];

/** what the person has selected: a slot, and inside it a part and one of its takes */
export interface Selection {
  slotId: string;
  part?: PartKind;
  takeId?: string;
}

/** a slot kind whose rows are tall (196 px: two lines of 72 px takes) or short (150 px: one) */
export const ROW_HEIGHT = { timed: 196, untimed: 150 } as const;
/** a group header's height in the windowed list */
export const GROUP_HEIGHT = 30;
/** a group of kept media only (no part a person reviews) starts collapsed past this many slots */
export const COLLAPSE_OVER = 50;
/** the seconds of a timed slot that names none */
export const DEFAULT_SLOT_SECONDS = 2;
const OTHER_GROUP = { id: "_other", label: "Other" };

// ── the part state (C7) ──────────────────────────────────────────────────

const STATE_MARK_KINDS: ReadonlySet<Mark["kind"]> = new Set(["pick", "approve", "redo", "reject", "clear"]);

// replaced by stages.ts after the wave-3 merge
/**
 * A part's state (C7): `in-progress` while a live run names the slot; else the
 * LATEST state mark of (slot, part) wins — approve → approved, pick → picked,
 * redo or reject → redo; `clear` (or no mark) falls back to the takes: an
 * arrived take → to-review, none → nothing. Notes and answers change no state.
 */
export function partStateOf(_plan: Plan, slot: Slot, part: PartKind, takes: readonly Take[], marks: readonly Mark[], liveSlotIds?: ReadonlySet<string>): PartState {
  if (liveSlotIds?.has(slot.id)) return "in-progress";
  let latest: Mark | undefined;
  for (const m of marks) {
    if (m.slotId !== slot.id || m.part !== part || !STATE_MARK_KINDS.has(m.kind)) continue;
    if (!latest || m.at >= latest.at) latest = m;
  }
  if (latest && latest.kind !== "clear") return latest.kind === "approve" ? "approved" : latest.kind === "pick" ? "picked" : "redo";
  return takes.some((t) => t.slotId === slot.id && t.part === part && t.status === "arrived") ? "to-review" : "nothing";
}

/** a slot's one state, from its reviewed parts in playbook order: any redo, else any live run, else the first part not approved, else approved */
export function slotStateOf(states: readonly PartState[]): PartState {
  if (states.length === 0) return "nothing";
  if (states.includes("redo")) return "redo";
  if (states.includes("in-progress")) return "in-progress";
  return states.find((s) => s !== "approved") ?? "approved";
}

// ── rows ─────────────────────────────────────────────────────────────────

export interface TakeBadge {
  /** what the thumbnail wears: ✓ (a person), ✓T (trust), pick, redo, ✗, and "kit …" for an imported kit's own marks */
  text: string;
  kind: "approved" | "trust" | "pick" | "redo" | "reject";
  by: Mark["by"];
  /** the tooltip: who, and the note */
  title: string;
}

export interface TakeCell {
  take: Take;
  /** the latest state mark on this take since the part was last cleared; null = none */
  badge: TakeBadge | null;
  /** notes and answers left on this take */
  notes: string[];
  /** the latest verdict of each check on this take */
  verdicts: Verdict[];
}

export interface PartRow {
  part: PartKind;
  label: string;
  /** the stage that makes this part (playbook); null for a part the slot kind does not name (an imported extra) */
  stage: string | null;
  state: PartState;
  /** the slot kind names this part (a reviewed part); false = kept takes of another part (4K copies, uploads) */
  inPlaybook: boolean;
  /** the check ids the playbook runs on every arriving take of this part */
  checks: string[];
  /** every take, oldest first */
  takes: TakeCell[];
}

export interface RefCell {
  refId: string;
  role: RefRole;
  name: string;
  /** the plan holds no reference with this id (shown, never dropped) */
  missing: boolean;
}

export interface SlotRow {
  id: string;
  slot: Slot;
  kindLabel: string;
  group: string;
  section: { id: string; label: string; kind: string };
  words: string;
  idea: string;
  why: string;
  motion?: Slot["motion"];
  product: boolean;
  start?: number;
  seconds?: number;
  timed: boolean;
  refs: RefCell[];
  parts: PartRow[];
  state: PartState;
  /** FAIL / UNSURE verdicts on the takes that matter (the approved take of a part, else its newest arrived take) */
  flags: number;
  /** the row's fixed height in the windowed list (the slot kind decides) */
  height: number;
  /** what the search reads, lower case */
  haystack: string;
}

export interface RowGroup {
  id: string;
  label: string;
  rows: SlotRow[];
}

const byScript = (rank: ReadonlyMap<string, number>, unknown: number) => (a: Slot, b: Slot) =>
  (rank.get(a.section) ?? unknown) - (rank.get(b.section) ?? unknown) || a.order - b.order || a.id.localeCompare(b.id, "en", { numeric: true });

const takeOrderOf = (a: Take, b: Take) => a.n - b.n || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

function who(by: Mark["by"]): string {
  return by === "person" ? "a person" : by === "agent" ? "an agent" : by === "trust" ? "trust (an agent, with trust on)" : "the imported kit";
}

function badgeOf(m: Mark): TakeBadge {
  const kit = m.by === "kit" ? "kit " : "";
  const note = m.note ? `: ${m.note}` : "";
  switch (m.kind) {
    case "approve":
      return m.by === "trust" ? { text: "✓T", kind: "trust", by: m.by, title: `approved by trust${note}` } : { text: `${kit}✓`, kind: "approved", by: m.by, title: `approved by ${who(m.by)}${note}` };
    case "pick":
      return { text: `${kit}pick`, kind: "pick", by: m.by, title: `picked by ${who(m.by)}${note}` };
    case "reject":
      return { text: `${kit}✗`, kind: "reject", by: m.by, title: `rejected by ${who(m.by)}${note}` };
    default:
      return { text: `${kit}redo`, kind: "redo", by: m.by, title: `sent back by ${who(m.by)}${note}` };
  }
}

/** the latest verdict per (take, check); verdicts on known examples are not takes' */
function latestVerdicts(verdicts: readonly Verdict[] | null): Map<string, Map<string, Verdict>> {
  const out = new Map<string, Map<string, Verdict>>();
  for (const v of verdicts ?? []) {
    if (v.exampleId) continue;
    let m = out.get(v.takeId);
    if (!m) out.set(v.takeId, (m = new Map()));
    const prev = m.get(v.checkId);
    if (!prev || v.at >= prev.at) m.set(v.checkId, v);
  }
  return out;
}

interface SlotIndex {
  takes: Map<string, Take[]>;
  marks: Map<string, Mark[]>;
}

function indexBySlot(takes: readonly Take[], marks: readonly Mark[]): SlotIndex {
  const t = new Map<string, Take[]>();
  for (const x of takes) {
    const list = t.get(x.slotId);
    if (list) list.push(x);
    else t.set(x.slotId, [x]);
  }
  for (const list of t.values()) list.sort(takeOrderOf);
  const m = new Map<string, Mark[]>();
  marks.forEach((x) => {
    const list = m.get(x.slotId);
    if (list) list.push(x);
    else m.set(x.slotId, [x]);
  });
  for (const list of m.values()) list.sort((a, b) => a.at - b.at); // stable: equal times keep their stored order
  return { takes: t, marks: m };
}

/** the parts a slot shows: the kind's parts in playbook order, then any other part its takes name (in PART_KINDS order) */
function partKindsOf(kind: SlotKind | undefined, takes: readonly Take[]): { part: PartKind; spec: SlotKind["parts"][number] | undefined }[] {
  const out: { part: PartKind; spec: SlotKind["parts"][number] | undefined }[] = (kind?.parts ?? []).map((spec) => ({ part: spec.kind, spec }));
  for (const p of PART_KINDS) if (!out.some((x) => x.part === p) && takes.some((t) => t.part === p)) out.push({ part: p, spec: undefined });
  return out;
}

function cellsOf(partTakes: readonly Take[], partMarks: readonly Mark[], verdicts: ReadonlyMap<string, ReadonlyMap<string, Verdict>>): TakeCell[] {
  const current = new Map<string, Mark>();
  const notes = new Map<string, string[]>();
  for (const m of partMarks) {
    if (m.kind === "clear") {
      current.clear(); // C7: a clear resets the part to its takes
      continue;
    }
    if (!m.takeId) continue;
    if (m.kind === "note" || m.kind === "answer") {
      if (m.note) notes.set(m.takeId, [...(notes.get(m.takeId) ?? []), m.note]);
      continue;
    }
    current.set(m.takeId, m);
  }
  return partTakes.map((take) => {
    const m = current.get(take.id);
    return { take, badge: m ? badgeOf(m) : null, notes: notes.get(take.id) ?? [], verdicts: [...(verdicts.get(take.id)?.values() ?? [])] };
  });
}

const isApprovedCell = (c: TakeCell) => c.badge?.kind === "approved" || c.badge?.kind === "trust";

function newestArrived(p: PartRow): TakeCell | undefined {
  for (let i = p.takes.length - 1; i >= 0; i--) if (p.takes[i].take.status === "arrived") return p.takes[i];
  return undefined;
}

/** a part's takes that matter for flags: its approved take(s) when the part is approved, else its newest arrived take */
function takesThatMatter(p: PartRow): TakeCell[] {
  if (p.state === "approved") {
    const ok = p.takes.filter(isApprovedCell);
    if (ok.length) return ok;
  }
  const n = newestArrived(p);
  return n ? [n] : [];
}

function buildRow(plan: Plan, slot: Slot, idx: SlotIndex, verdicts: ReadonlyMap<string, ReadonlyMap<string, Verdict>>, sections: ReadonlyMap<string, { id: string; label: string; kind: string }>, liveSlotIds?: ReadonlySet<string>): SlotRow {
  const pb = plan.playbook.frozen;
  const kind = slotKindOf(pb, slot.kind);
  const slotTakes = idx.takes.get(slot.id) ?? [];
  const slotMarks = idx.marks.get(slot.id) ?? [];
  const parts: PartRow[] = partKindsOf(kind, slotTakes).map(({ part, spec }) => {
    const partTakes = slotTakes.filter((t) => t.part === part);
    return {
      part,
      label: PART_LABEL[part],
      stage: spec?.stage ?? null,
      state: partStateOf(plan, slot, part, partTakes, slotMarks, liveSlotIds),
      inPlaybook: spec !== undefined,
      checks: [...(spec?.checks ?? [])],
      takes: cellsOf(partTakes, slotMarks.filter((m) => m.part === part), verdicts),
    };
  });
  const judged = parts.filter((p) => p.inPlaybook);
  const reviewed = judged.length ? judged : parts;
  let flags = 0;
  for (const p of reviewed) for (const c of takesThatMatter(p)) flags += c.verdicts.filter((v) => v.answer === "FAIL" || v.answer === "UNSURE").length;
  const refs: RefCell[] = slot.refs.map((r) => {
    const ref = plan.references.find((x) => x.id === r.refId);
    return { refId: r.refId, role: r.role, name: ref?.name ?? r.refId, missing: !ref };
  });
  const section = sections.get(slot.section) ?? { id: slot.section, label: slot.section, kind: "other" };
  const timed = kind?.timed ?? false;
  return {
    id: slot.id,
    slot,
    kindLabel: kind?.label ?? slot.kind,
    group: kind?.group ?? OTHER_GROUP.id,
    section,
    words: slot.words,
    idea: slot.idea,
    why: slot.why,
    ...(slot.motion !== undefined ? { motion: slot.motion } : {}),
    product: slot.product,
    ...(slot.start !== undefined ? { start: slot.start } : {}),
    ...(slot.seconds !== undefined ? { seconds: slot.seconds } : {}),
    timed,
    refs,
    parts,
    state: slotStateOf(reviewed.map((p) => p.state)),
    flags,
    height: timed ? ROW_HEIGHT.timed : ROW_HEIGHT.untimed,
    haystack: [slot.id, slot.words, slot.idea, slot.why, section.label, ...Object.values(slot.prompts), ...refs.map((r) => r.name)].join("\n").toLowerCase(),
  };
}

/** every slot's row, grouped by the playbook's groups (in its order), each group in script order; empty groups are left out */
export function buildRows(plan: Plan, takes: readonly Take[], marks: readonly Mark[], verdicts: readonly Verdict[] | null, liveSlotIds?: ReadonlySet<string>): RowGroup[] {
  const pb = plan.playbook.frozen;
  const sectionList = plan.script.sections;
  const rank = new Map(sectionList.map((s, i) => [s.id, i]));
  const sections = new Map(sectionList.map((s) => [s.id, { id: s.id, label: s.label, kind: s.kind as string }]));
  const idx = indexBySlot(takes, marks);
  const v = latestVerdicts(verdicts);
  const groups: RowGroup[] = pb.groups.map((g) => ({ id: g.id, label: g.label, rows: [] }));
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const slot of [...plan.slots].sort(byScript(rank, sectionList.length))) {
    const row = buildRow(plan, slot, idx, v, sections, liveSlotIds);
    let g = byId.get(row.group);
    if (!g) {
      g = { id: row.group, label: row.group === OTHER_GROUP.id ? OTHER_GROUP.label : row.group, rows: [] };
      groups.push(g);
      byId.set(g.id, g);
    }
    g.rows.push(row);
  }
  return groups.filter((g) => g.rows.length > 0);
}

/** the rows whose text holds EVERY word of the query (any case); an empty query keeps every row */
export function searchRows(groups: readonly RowGroup[], query: string): RowGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...groups];
  return groups.map((g) => ({ ...g, rows: g.rows.filter((r) => words.every((w) => r.haystack.includes(w))) })).filter((g) => g.rows.length > 0);
}

export function matchesFilter(row: SlotRow, filter: FilterId): boolean {
  switch (filter) {
    case "all":
      return true;
    case "review":
      return row.state === "to-review" || row.state === "picked"; // a pick still waits for a person's approval
    case "redo":
      return row.state === "redo";
    case "approved":
      return row.state === "approved";
    case "progress":
      return row.state === "in-progress";
    case "flags":
      return row.flags > 0;
  }
}

export function filterRows(groups: readonly RowGroup[], filter: FilterId): RowGroup[] {
  if (filter === "all") return [...groups];
  return groups.map((g) => ({ ...g, rows: g.rows.filter((r) => matchesFilter(r, filter)) })).filter((g) => g.rows.length > 0);
}

/** the Storyboard's rows: one per slot in script order, grouped by the playbook's groups, then searched and filtered */
export function rowsOf(plan: Plan, takes: readonly Take[], marks: readonly Mark[], verdicts: readonly Verdict[] | null, filter: FilterId, query: string, liveSlotIds?: ReadonlySet<string>): RowGroup[] {
  return filterRows(searchRows(buildRows(plan, takes, marks, verdicts, liveSlotIds), query), filter);
}

export const flatRows = (groups: readonly RowGroup[]): SlotRow[] => groups.flatMap((g) => g.rows);

export interface FilterCounts {
  all: number;
  review: number;
  redo: number;
  approved: number;
  progress: number;
  flags: number;
}

/** the filter bar's numbers: one state per slot, check flags beside them */
export function countsOf(rows: readonly SlotRow[]): FilterCounts {
  const c: FilterCounts = { all: rows.length, review: 0, redo: 0, approved: 0, progress: 0, flags: 0 };
  for (const r of rows) {
    if (matchesFilter(r, "review")) c.review++;
    else if (r.state === "redo") c.redo++;
    else if (r.state === "approved") c.approved++;
    else if (r.state === "in-progress") c.progress++;
    if (r.flags > 0) c.flags++;
  }
  return c;
}

/** a playbook group of kept media only (every part `extra`: uploads, 4K copies, cleaned pictures — nothing to review) starts collapsed when it holds more than COLLAPSE_OVER slots */
export function defaultCollapsed(plan: Plan): Record<string, boolean> {
  const pb = plan.playbook.frozen;
  const counts = new Map<string, number>();
  for (const s of plan.slots) {
    const g = slotKindOf(pb, s.kind)?.group ?? OTHER_GROUP.id;
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const out: Record<string, boolean> = {};
  for (const g of pb.groups) {
    const kinds = pb.slotKinds.filter((k) => k.group === g.id);
    const keptOnly = kinds.length > 0 && kinds.every((k) => k.parts.every((p) => p.kind === "extra"));
    if (keptOnly && (counts.get(g.id) ?? 0) > COLLAPSE_OVER) out[g.id] = true;
  }
  return out;
}

// ── check chips ──────────────────────────────────────────────────────────

export interface CheckChip {
  takeId: string;
  part: PartKind;
  n: number;
  checkId: string;
  /** a check the playbook names with no verdict on an arrived take reads NOT_CHECKED — never passed */
  answer: CheckAnswer;
  verdict: Verdict | null;
}

/** the selected take as (part row, cell); null when the selection names no take of this row */
export function selectedCell(row: SlotRow, sel: Selection | null): { part: PartRow; cell: TakeCell } | null {
  if (!sel || sel.slotId !== row.id || !sel.takeId) return null;
  for (const part of row.parts) {
    const cell = part.takes.find((c) => c.take.id === sel.takeId);
    if (cell) return { part, cell };
  }
  return null;
}

function chipsFor(p: PartRow, cell: TakeCell): CheckChip[] {
  const base = { takeId: cell.take.id, part: p.part, n: cell.take.n };
  const left = new Map(cell.verdicts.map((v) => [v.checkId, v]));
  const out: CheckChip[] = [];
  for (const checkId of p.checks) {
    const v = left.get(checkId);
    left.delete(checkId);
    if (v) out.push({ ...base, checkId, answer: v.answer, verdict: v });
    else if (cell.take.status === "arrived") out.push({ ...base, checkId, answer: "NOT_CHECKED", verdict: null });
  }
  for (const v of left.values()) out.push({ ...base, checkId: v.checkId, answer: v.answer, verdict: v });
  return out;
}

/** the checks column: the selected take of the row, else the newest arrived take of each part — one chip per named check or verdict */
export function chipsOf(row: SlotRow, sel: Selection | null): CheckChip[] {
  const picked = selectedCell(row, sel);
  if (picked) return chipsFor(picked.part, picked.cell);
  const out: CheckChip[] = [];
  for (const p of row.parts) {
    const cell = newestArrived(p);
    if (cell) out.push(...chipsFor(p, cell));
  }
  return out;
}

// ── the element budget (NFR-PERF-03) ─────────────────────────────────────

/** a mounted row may draw at most this many elements (14 rows ≈ 1,700 — the page stays under 2,000) */
export const ROW_BUDGET = 120;

/**
 * What SlotRow draws, element by element — SlotRow renders from these same
 * numbers (the caps), so the estimate and the row agree. Badges and take
 * numbers are CSS (`attr()` in a pseudo-element), never elements.
 */
export const ROW_TEMPLATE = {
  /** the row box and its head line: the box, id, time, words, state dot */
  head: 6,
  /** the four-column box */
  cols: 1,
  /** "What we want": column, heading, idea, why, motion / seconds */
  want: 5,
  /** "Built from": column + heading */
  refsBox: 2,
  maxRefs: 4,
  /** "Takes": column + heading */
  takesBox: 2,
  maxParts: 4,
  /** one part line: the line + its name */
  partLine: 2,
  maxThumbs: 4,
  /** a take with a picture: the button + CardPicture's box + its img */
  thumb: 3,
  /** a missing take: the button alone (its word is text) */
  thumbMissing: 1,
  /** ‹ · "3–6 of 14" · › */
  pager: 3,
  /** "Checks": column + heading */
  checksBox: 2,
  maxChips: 6,
  /** a "+N more" line */
  more: 1,
  /** a "none yet" line */
  empty: 1,
} as const;

export const hasPicture = (c: TakeCell): boolean => c.take.status === "arrived" && c.take.handle !== undefined;

/** the window of takes a part line shows: all of them when they fit, else `max` around the selected take (it sits at the right edge), else the newest */
export function thumbWindow(count: number, selectedIndex: number, max: number = ROW_TEMPLATE.maxThumbs): { start: number; end: number } {
  if (count <= max) return { start: 0, end: count };
  if (selectedIndex < 0) return { start: count - max, end: count };
  const start = Math.min(count - max, Math.max(0, selectedIndex - (max - 1)));
  return { start, end: start + max };
}

export function partWindow(p: PartRow, slotId: string, sel: Selection | null): { start: number; end: number } {
  const i = sel && sel.slotId === slotId && sel.takeId ? p.takes.findIndex((c) => c.take.id === sel.takeId) : -1;
  return thumbWindow(p.takes.length, i);
}

/** the elements a mounted SlotRow draws for this row and selection (`checksOn` = the verify plugin answers) */
export function rowElementEstimate(row: SlotRow, sel: Selection | null, checksOn: boolean): number {
  const T = ROW_TEMPLATE;
  let n = T.head + T.cols + T.want;
  n += T.refsBox + (row.refs.length === 0 ? T.empty : Math.min(row.refs.length, T.maxRefs) + (row.refs.length > T.maxRefs ? T.more : 0));
  n += T.takesBox;
  for (const p of row.parts.slice(0, T.maxParts)) {
    n += T.partLine;
    if (p.takes.length === 0) {
      n += T.empty;
      continue;
    }
    const w = partWindow(p, row.id, sel);
    for (const c of p.takes.slice(w.start, w.end)) n += hasPicture(c) ? T.thumb : T.thumbMissing;
    if (p.takes.length > T.maxThumbs) n += T.pager;
  }
  if (row.parts.length > T.maxParts) n += T.more;
  n += T.checksBox;
  if (!checksOn) return n + T.empty;
  const chips = chipsOf(row, sel).length;
  return n + (chips === 0 ? T.empty : Math.min(chips, T.maxChips) + (chips > T.maxChips ? T.more : 0));
}

// ── selection ────────────────────────────────────────────────────────────

/** every take of a row in reading order: part by part, oldest first */
export function takeOrder(row: SlotRow): { part: PartKind; cell: TakeCell }[] {
  return row.parts.flatMap((p) => p.takes.map((cell) => ({ part: p.part, cell })));
}

/**
 * The take a slot opens on: the first reviewed part not approved that has
 * takes — its newest take that arrived (else its newest); when every part is
 * approved, the approved take of the last one; a slot with no take selects
 * only the slot.
 */
export function defaultSelection(row: SlotRow): Selection {
  const judged = row.parts.filter((p) => p.inPlaybook);
  const pool = judged.length ? judged : row.parts;
  const open = pool.find((p) => p.state !== "approved" && p.takes.length > 0);
  if (open) {
    const cell = newestArrived(open) ?? open.takes[open.takes.length - 1];
    return { slotId: row.id, part: open.part, takeId: cell.take.id };
  }
  for (let i = pool.length - 1; i >= 0; i--) {
    const ok = pool[i].takes.filter(isApprovedCell).at(-1);
    if (ok) return { slotId: row.id, part: pool[i].part, takeId: ok.take.id };
  }
  const any = takeOrder(row).at(-1);
  return any ? { slotId: row.id, part: any.part, takeId: any.cell.take.id } : { slotId: row.id };
}

/** Down / Up: the next or previous row SHOWN (filtered, searched, not collapsed); at either end the selection stays */
export function moveSlot(rows: readonly SlotRow[], sel: Selection | null, dir: 1 | -1): Selection | null {
  if (rows.length === 0) return null;
  const i = sel ? rows.findIndex((r) => r.id === sel.slotId) : -1;
  const j = i < 0 ? (dir > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, i + dir));
  if (i === j && sel) return sel;
  return defaultSelection(rows[j]);
}

/** Right / Left: the next or previous take of the row, across its parts; at either end the selection stays; a row with no take selects nothing */
export function moveTake(row: SlotRow, sel: Selection | null, dir: 1 | -1): Selection | null {
  const order = takeOrder(row);
  if (order.length === 0) return null;
  const i = sel && sel.slotId === row.id && sel.takeId ? order.findIndex((o) => o.cell.take.id === sel.takeId) : -1;
  const j = i < 0 ? (dir > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, i + dir));
  return { slotId: row.id, part: order[j].part, takeId: order[j].cell.take.id };
}

// ── the ad to scale (FR-PLN-06) ──────────────────────────────────────────

export interface StripBar {
  slotId: string;
  /** seconds from the start of the lane's time axis */
  start: number;
  seconds: number;
  state: PartState;
  /** the slot kind: one track per timed kind inside a lane */
  track: string;
}

export interface StripLane {
  id: string;
  label: string;
  kind: "hook" | "body";
  /** the timed slot kinds drawn in this lane, in the playbook's order */
  tracks: string[];
  bars: StripBar[];
}

export interface Strip {
  lanes: StripLane[];
  /** the longest lane's end, in seconds (0 = nothing timed) */
  end: number;
}

/** every slot's one state (the rows' rule, without the cells) */
function slotStates(plan: Plan, takes: readonly Take[], marks: readonly Mark[], liveSlotIds?: ReadonlySet<string>): Map<string, PartState> {
  const pb = plan.playbook.frozen;
  const idx = indexBySlot(takes, marks);
  const out = new Map<string, PartState>();
  for (const slot of plan.slots) {
    const kind = slotKindOf(pb, slot.kind);
    const slotTakes = idx.takes.get(slot.id) ?? [];
    const slotMarks = idx.marks.get(slot.id) ?? [];
    const parts = partKindsOf(kind, slotTakes);
    const judged = parts.filter((p) => p.spec);
    const states = (judged.length ? judged : parts).map(({ part }) => partStateOf(plan, slot, part, slotTakes.filter((t) => t.part === part), slotMarks, liveSlotIds));
    out.set(slot.id, slotStateOf(states));
  }
  return out;
}

/**
 * The ad to scale: a lane per hook section (script order), then ONE Body lane
 * for body, CTA and other sections. Only timed slot kinds get a bar. A bar
 * starts at the slot's `start`, else where the previous slot of the same lane
 * and track ended; it lasts the slot's `seconds`, else DEFAULT_SLOT_SECONDS.
 */
export function stripOf(plan: Plan, takes: readonly Take[], marks: readonly Mark[], liveSlotIds?: ReadonlySet<string>): Strip {
  const pb = plan.playbook.frozen;
  const sections = plan.script.sections;
  const rank = new Map(sections.map((s, i) => [s.id, i]));
  const kindRank = new Map(pb.slotKinds.map((k, i) => [k.id, i]));
  const states = slotStates(plan, takes, marks, liveSlotIds);
  const hooks: StripLane[] = sections.filter((s) => s.kind === "hook").map((s) => ({ id: s.id, label: s.label, kind: "hook", tracks: [], bars: [] }));
  const laneOf = new Map(hooks.map((l) => [l.id, l]));
  const body: StripLane = { id: "body", label: "Body", kind: "body", tracks: [], bars: [] };
  const cursors = new Map<string, number>();
  let end = 0;
  for (const slot of plan.slots.filter((s) => slotKindOf(pb, s.kind)?.timed).sort(byScript(rank, sections.length))) {
    const lane = laneOf.get(slot.section) ?? body;
    const key = `${lane.id}\u0000${slot.kind}`;
    const start = slot.start ?? cursors.get(key) ?? 0;
    const seconds = slot.seconds ?? DEFAULT_SLOT_SECONDS;
    cursors.set(key, Math.max(cursors.get(key) ?? 0, start + seconds));
    lane.bars.push({ slotId: slot.id, start, seconds, state: states.get(slot.id) ?? "nothing", track: slot.kind });
    if (!lane.tracks.includes(slot.kind)) lane.tracks.push(slot.kind);
    end = Math.max(end, start + seconds);
  }
  const lanes = sections.some((s) => s.kind !== "hook") || body.bars.length > 0 ? [...hooks, body] : hooks;
  for (const l of lanes) l.tracks.sort((a, b) => (kindRank.get(a) ?? 99) - (kindRank.get(b) ?? 99));
  return { lanes, end };
}

const pct = (x: number): string => String(Number(Math.min(100, Math.max(0, x)).toFixed(3)));

/**
 * One track of a lane as ONE CSS gradient: a stop per bar in its state's
 * token, transparent between them, a hairline gap at each bar's end — so a
 * lane of 400 bars is one element, not 400 (NFR-PERF-03).
 */
export function laneGradient(bars: readonly StripBar[], end: number): string {
  if (end <= 0 || bars.length === 0) return "none";
  const stops: string[] = [];
  let cursor = 0;
  for (const b of [...bars].sort((x, y) => x.start - y.start)) {
    const a = Math.max(0, (b.start / end) * 100);
    const z = Math.min(100, ((b.start + b.seconds) / end) * 100);
    if (z <= a) continue;
    const from = Math.max(a, cursor);
    const to = z - Math.min(0.25, (z - a) * 0.15); // the hairline gap that tells neighbours apart
    if (to <= from) continue;
    if (from > cursor) stops.push(`transparent ${pct(cursor)}% ${pct(from)}%`);
    stops.push(`${STATE_COLOR[b.state]} ${pct(from)}% ${pct(to)}%`);
    cursor = to;
  }
  if (stops.length === 0) return "none";
  if (cursor < 100) stops.push(`transparent ${pct(cursor)}% 100%`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** the bar under a point of a track (the top one where bars overlap) */
export function barAt(bars: readonly StripBar[], t: number): StripBar | null {
  let hit: StripBar | null = null;
  for (const b of bars) if (t >= b.start && t < b.start + b.seconds) hit = b;
  return hit;
}

/** the strip's second marks: a round step that gives at most eight of them */
export function ticksOf(end: number): number[] {
  if (end <= 0) return [0];
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => end / s <= 8) ?? Math.ceil(end / 8);
  const out: number[] = [];
  for (let t = 0; t <= end + 1e-9; t += step) out.push(t);
  return out;
}

// ── stages (C7) ──────────────────────────────────────────────────────────

export interface StageCell {
  id: string;
  label: string;
  gate: boolean;
  state: "passed" | "current" | "waiting" | "todo";
  /** slots with a part made in this stage that no person approved */
  blockers: string[];
}

export interface StageView {
  current: string;
  stages: StageCell[];
}

// replaced by stages.ts after the wave-3 merge
/** The plan's stages in playbook order: passed (its gate passed), the current one (the first not passed), waiting (a gate someone asked to pass), todo. */
export function stageView(plan: Plan, takes: readonly Take[], marks: readonly Mark[]): StageView {
  const pb = plan.playbook.frozen;
  const idx = indexBySlot(takes, marks);
  const blockers = new Map<string, string[]>(pb.stages.map((s) => [s.id, []]));
  for (const slot of plan.slots) {
    const kind = slotKindOf(pb, slot.kind);
    for (const spec of kind?.parts ?? []) {
      const state = partStateOf(plan, slot, spec.kind, (idx.takes.get(slot.id) ?? []).filter((t) => t.part === spec.kind), idx.marks.get(slot.id) ?? []);
      const list = blockers.get(spec.stage);
      if (state !== "approved" && list && !list.includes(slot.id)) list.push(slot.id);
    }
  }
  let current: string | null = null;
  const stages = pb.stages.map((s): StageCell => {
    const gate = plan.gates[s.id];
    let state: StageCell["state"];
    if (gate?.state === "passed") state = "passed";
    else if (current === null) {
      current = s.id;
      state = "current";
    } else state = gate?.state === "waiting" ? "waiting" : "todo";
    return { id: s.id, label: s.label, gate: s.gate, state, blockers: blockers.get(s.id) ?? [] };
  });
  return { current: current ?? pb.stages[pb.stages.length - 1].id, stages };
}

/** how many reviewed parts of each stage wait for a person (to review or picked) */
export function reviewByStage(rows: readonly SlotRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) for (const p of r.parts) if (p.inPlaybook && p.stage && (p.state === "to-review" || p.state === "picked")) out[p.stage] = (out[p.stage] ?? 0) + 1;
  return out;
}

// ── small words ──────────────────────────────────────────────────────────

/** 12.4 → "0:12.4" */
export function secText(t: number): string {
  if (!Number.isFinite(t) || t < 0) return "0:00.0";
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
}

/** a slot's place on the ad: "0:12.4 – 0:14.9", "4.0 s", or "" */
export function spanText(start: number | undefined, seconds: number | undefined): string {
  if (start !== undefined) return `${secText(start)} – ${secText(start + (seconds ?? DEFAULT_SLOT_SECONDS))}`;
  return seconds !== undefined ? `${seconds.toFixed(1)} s` : "";
}

/** "9:16" → 0.5625; anything unreadable → 9 / 16 */
export function aspectOf(text: string | undefined): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/.exec(text ?? "");
  const w = m ? Number(m[1]) : 0;
  const h = m ? Number(m[2]) : 0;
  return w > 0 && h > 0 ? w / h : 9 / 16;
}
