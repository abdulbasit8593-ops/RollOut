/**
 * The plan repository: the plans of record, their takes and their marks, the
 * project's notes, its brief and its reference ads in ONE plugin database,
 * `broll-production` v2 (stores `plans`, `takes`, `marks`, `notes`,
 * `refAds` — keyPath `id` — and `briefs`, keyPath `projectId`; v2 added the
 * last three and kept every v1 record). How it behaves:
 *
 *   lazy      the database opens on the first read or write, never during
 *             activate (a host without IndexedDB still activates); a failed
 *             open answers NOT_AVAILABLE and the next call tries again.
 *   cached    each store is read ONCE per session (`getAll`, no index
 *             queries) and kept in memory; reads answer from the cache as
 *             deep copies, so a caller may change what it got.
 *   checked   every record is parsed with its schema on read — one that does
 *             not parse is reported (`warn`) and skipped, never deleted — and
 *             on write, where a record that does not parse is refused
 *             (BAD_PARAMS) so nothing unreadable is ever stored.
 *   one lane  writes run one at a time in call order; `updatePlan`,
 *             `updateNote`, `updateBrief` and `updateRefAd` read, change and
 *             write inside that lane, so two commands that change one record
 *             at once never lose each other's change.
 *   announced every write is announced after it is stored: `plan.changed
 *             { planId, what }` ("plan" | "takes" | "marks" | "gates" |
 *             "notes"); a new note `plan.noteAdded { projectId, planId?,
 *             noteId }`, a changed one `plan.noteChanged { projectId,
 *             planId?, noteId, state }` (and `plan.changed` "notes" when it
 *             names a plan); a brief or a reference ad `plan.briefChanged
 *             { projectId, what: "brief" | "refAds" }`.
 *
 * `putPlan` bumps `rev` (never below the stored one) and sets `updatedAt`.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { BriefSchema, MarkSchema, NoteSchema, PlanSchema, RefAdSchema, TakeSchema, type Brief, type Mark, type Note, type Plan, type RefAd, type Take } from "../../kernel/protocol/harness";
import type { PluginDatabase, PluginDbSchema } from "../../kernel/services/pluginDb";

export const PRODUCTION_DB = "broll-production";
export const PRODUCTION_DB_SCHEMA: PluginDbSchema = {
  version: 2,
  stores: { plans: { keyPath: "id" }, takes: { keyPath: "id" }, marks: { keyPath: "id" }, notes: { keyPath: "id" }, briefs: { keyPath: "projectId" }, refAds: { keyPath: "id" } },
};

/** The plan store's main event, after every write that concerns one plan. */
export const PLAN_CHANGED = "plan.changed";
export const PLAN_CHANGES = ["plan", "takes", "marks", "gates", "notes"] as const;
export type PlanChange = (typeof PLAN_CHANGES)[number];
export interface PlanChangedPayload {
  planId: string;
  what: PlanChange;
}
/** A note arrived (an agent waits for it: it is a notice). */
export const NOTE_ADDED = "plan.noteAdded";
/** A note was answered or closed. */
export const NOTE_CHANGED = "plan.noteChanged";
/** The project's brief or its reference ads changed. */
export const BRIEF_CHANGED = "plan.briefChanged";

export interface PlanRepoDeps {
  /** opens the database (the plugin passes `ctx.databases.open(PRODUCTION_DB, PRODUCTION_DB_SCHEMA)`) */
  open(): Promise<PluginDatabase>;
  /** announces a write (the plugin passes `ctx.events.emit`) */
  emit(name: string, payload: unknown): void;
  /** reports a record that does not parse (the plugin passes `ctx.log.warn`) */
  warn(text: string, detail?: string): void;
  now?(): number;
}

export interface PlanRepo {
  /** the plans of one project, oldest first */
  listPlans(projectId: string): Promise<Plan[]>;
  getPlan(id: string): Promise<Plan | undefined>;
  /** stores a plan (new or changed): `rev` + 1 and `updatedAt` now; returns what was stored */
  putPlan(plan: Plan, what?: "plan" | "gates"): Promise<Plan>;
  /** read, change and store one plan inside the write lane; `change` returns the next plan, or null for no change. NOT_FOUND when the plan does not exist. */
  updatePlan(planId: string, change: (plan: Plan) => Plan | null, what?: "plan" | "gates"): Promise<Plan>;
  /** a plan's takes, oldest first */
  takesOf(planId: string): Promise<Take[]>;
  putTakes(takes: Take[]): Promise<void>;
  /** a plan's marks, oldest first */
  marksOf(planId: string): Promise<Mark[]>;
  putMarks(marks: Mark[]): Promise<void>;
  /** a project's notes, oldest first */
  notesOf(projectId: string): Promise<Note[]>;
  getNote(id: string): Promise<Note | undefined>;
  /** stores NEW notes (each announced with plan.noteAdded) */
  addNotes(notes: Note[]): Promise<void>;
  /** read, change and store one note inside the write lane (null = no change); NOT_FOUND when it does not exist */
  updateNote(id: string, change: (note: Note) => Note | null): Promise<Note>;
  /** a project's brief, when one was ever stored */
  briefOf(projectId: string): Promise<Brief | undefined>;
  /** read, change and store a project's brief inside the write lane (null = no change) */
  updateBrief(projectId: string, change: (cur: Brief | undefined) => Brief | null): Promise<Brief | undefined>;
  /** a project's reference ads, oldest first */
  refAdsOf(projectId: string): Promise<RefAd[]>;
  putRefAd(ad: RefAd): Promise<RefAd>;
  /** read, change and store one reference ad inside the write lane (null = no change); NOT_FOUND when it does not exist */
  updateRefAd(id: string, change: (ad: RefAd) => RefAd | null): Promise<RefAd>;
}

type Store = "plans" | "takes" | "marks" | "notes" | "briefs" | "refAds";
type Grouped<T> = Map<string, Map<string, T>>;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const idOf = (row: unknown): string => {
  if (!row || typeof row !== "object") return "(no id)";
  const r = row as { id?: unknown; projectId?: unknown };
  return typeof r.id === "string" ? r.id : typeof r.projectId === "string" ? r.projectId : "(no id)";
};

function parseOrRefuse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new KernelError("BAD_PARAMS", `The ${what} does not match its schema and was not stored.`, `${idOf(value)}: ${z.prettifyError(r.error)}`);
  return r.data;
}

const byCreated = (a: { createdAt: number; id: string }, b: { createdAt: number; id: string }) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
const byAt = (a: { at: number; id: string }, b: { at: number; id: string }) => a.at - b.at || a.id.localeCompare(b.id);

export function createPlanRepo(deps: PlanRepoDeps): PlanRepo {
  const now = deps.now ?? Date.now;
  let db: Promise<PluginDatabase> | null = null;
  let plans: Promise<Map<string, Plan>> | null = null;
  let takes: Promise<Grouped<Take>> | null = null;
  let marks: Promise<Grouped<Mark>> | null = null;
  let notes: Promise<Map<string, Note>> | null = null;
  let briefs: Promise<Map<string, Brief>> | null = null;
  let refAds: Promise<Map<string, RefAd>> | null = null;
  let lane: Promise<unknown> = Promise.resolve();

  /** the memoized open; a failure is forgotten so the next call tries again */
  const database = (): Promise<PluginDatabase> => {
    if (!db) {
      const p = Promise.resolve().then(() => deps.open());
      db = p;
      p.catch(() => {
        if (db === p) db = null;
      });
    }
    return db.catch((e: unknown) => {
      throw new KernelError("NOT_AVAILABLE", "The plan store could not be opened.", `IndexedDB "${PRODUCTION_DB}": ${message(e)}`);
    });
  };

  const readAll = async <T>(store: Store, schema: z.ZodType<T>): Promise<T[]> => {
    const rows = await (await database()).getAll(store);
    const out: T[] = [];
    for (const row of rows) {
      const r = schema.safeParse(row);
      if (r.success) out.push(r.data);
      else deps.warn(`a record in ${PRODUCTION_DB}/${store} does not match its schema — skipped (it stays in the store)`, `${idOf(row)}: ${z.prettifyError(r.error)}`);
    }
    return out;
  };

  /** single-flight, forgotten on failure (the next call reads again) */
  const memo = <T>(get: () => Promise<T> | null, set: (p: Promise<T> | null) => void, load: () => Promise<T>): Promise<T> => {
    const have = get();
    if (have) return have;
    const p = load();
    set(p);
    p.catch(() => {
      if (get() === p) set(null);
    });
    return p;
  };
  const bucket = <T>(map: Grouped<T>, planId: string): Map<string, T> => {
    let b = map.get(planId);
    if (!b) map.set(planId, (b = new Map()));
    return b;
  };
  const grouped = async <T extends { id: string; planId: string }>(store: Store, schema: z.ZodType<T>): Promise<Grouped<T>> => {
    const map: Grouped<T> = new Map();
    for (const rec of await readAll(store, schema)) bucket(map, rec.planId).set(rec.id, rec);
    return map;
  };
  const keyed = async <T>(store: Store, schema: z.ZodType<T>, key: (t: T) => string): Promise<Map<string, T>> => new Map((await readAll(store, schema)).map((r) => [key(r), r]));
  const loadPlans = () =>
    memo(
      () => plans,
      (p) => (plans = p),
      () => keyed("plans", PlanSchema, (p) => p.id),
    );
  const loadTakes = () => memo(() => takes, (p) => (takes = p), () => grouped("takes", TakeSchema));
  const loadMarks = () => memo(() => marks, (p) => (marks = p), () => grouped("marks", MarkSchema));
  const loadNotes = () => memo(() => notes, (p) => (notes = p), () => keyed("notes", NoteSchema, (n) => n.id));
  const loadBriefs = () => memo(() => briefs, (p) => (briefs = p), () => keyed("briefs", BriefSchema, (b) => b.projectId));
  const loadRefAds = () => memo(() => refAds, (p) => (refAds = p), () => keyed("refAds", RefAdSchema, (a) => a.id));

  /** writes run one at a time, in call order; a failed write never blocks the next */
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const next = lane.then(job);
    lane = next.catch(() => undefined);
    return next;
  };
  const emit = (name: string, payload: unknown) => {
    try {
      deps.emit(name, payload);
    } catch {
      /* the plugin is going away — the write itself is stored */
    }
  };
  const announce = (planId: string, what: PlanChange) => emit(PLAN_CHANGED, { planId, what } satisfies PlanChangedPayload);

  /** inside the lane only */
  const writePlan = async (plan: Plan, what: "plan" | "gates"): Promise<Plan> => {
    const map = await loadPlans();
    const parsed = parseOrRefuse(PlanSchema, plan, "plan");
    const prev = map.get(parsed.id);
    const next: Plan = { ...parsed, rev: Math.max(prev?.rev ?? 0, parsed.rev) + 1, updatedAt: now() };
    await (await database()).put("plans", next);
    map.set(next.id, next);
    announce(next.id, what);
    return structuredClone(next);
  };

  const writeRecords = async <T extends { id: string; planId: string }>(store: "takes" | "marks", schema: z.ZodType<T>, load: () => Promise<Grouped<T>>, records: T[], what: "takes" | "marks"): Promise<void> => {
    if (records.length === 0) return;
    const map = await load();
    const parsed = records.map((r) => parseOrRefuse(schema, r, what === "takes" ? "take" : "mark"));
    const handle = await database();
    const touched = new Set<string>();
    try {
      for (const rec of parsed) {
        await handle.put(store, rec);
        bucket(map, rec.planId).set(rec.id, rec);
        touched.add(rec.planId);
      }
    } finally {
      for (const planId of touched) announce(planId, what);
    }
  };

  /** inside the lane only: parse, put, cache — one keyed record */
  const writeKeyed = async <T>(store: Store, schema: z.ZodType<T>, map: Map<string, T>, key: string, rec: T, what: string): Promise<T> => {
    const parsed = parseOrRefuse(schema, rec, what);
    await (await database()).put(store, parsed);
    map.set(key, parsed);
    return parsed;
  };

  return {
    async listPlans(projectId) {
      return [...(await loadPlans()).values()].filter((p) => p.projectId === projectId).sort(byCreated).map((p) => structuredClone(p));
    },
    async getPlan(id) {
      const p = (await loadPlans()).get(id);
      return p ? structuredClone(p) : undefined;
    },
    putPlan: (plan, what = "plan") => enqueue(() => writePlan(plan, what)),
    updatePlan: (planId, change, what = "plan") =>
      enqueue(async () => {
        const cur = (await loadPlans()).get(planId);
        if (!cur) throw new KernelError("NOT_FOUND", `No plan "${planId}".`, "plan.list lists the plans of the open project.");
        const next = change(structuredClone(cur));
        return next ? writePlan(next, what) : structuredClone(cur);
      }),
    async takesOf(planId) {
      return [...((await loadTakes()).get(planId)?.values() ?? [])].sort((a, b) => a.createdAt - b.createdAt || a.n - b.n || a.id.localeCompare(b.id)).map((t) => structuredClone(t));
    },
    putTakes: (list) => enqueue(() => writeRecords("takes", TakeSchema, loadTakes, list, "takes")),
    async marksOf(planId) {
      return [...((await loadMarks()).get(planId)?.values() ?? [])].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).map((m) => structuredClone(m));
    },
    putMarks: (list) => enqueue(() => writeRecords("marks", MarkSchema, loadMarks, list, "marks")),

    async notesOf(projectId) {
      return [...(await loadNotes()).values()].filter((n) => n.projectId === projectId).sort(byAt).map((n) => structuredClone(n));
    },
    async getNote(id) {
      const n = (await loadNotes()).get(id);
      return n ? structuredClone(n) : undefined;
    },
    addNotes: (list) =>
      enqueue(async () => {
        if (list.length === 0) return;
        const map = await loadNotes();
        const parsed = list.map((n) => parseOrRefuse(NoteSchema, n, "note"));
        for (const n of parsed) {
          await writeKeyed("notes", NoteSchema, map, n.id, n, "note");
          emit(NOTE_ADDED, { projectId: n.projectId, ...(n.planId ? { planId: n.planId } : {}), ...(n.slotId ? { slotId: n.slotId } : {}), ...(n.takeId ? { takeId: n.takeId } : {}), noteId: n.id });
        }
      }),
    updateNote: (id, change) =>
      enqueue(async () => {
        const map = await loadNotes();
        const cur = map.get(id);
        if (!cur) throw new KernelError("NOT_FOUND", `No note "${id}".`, "plan.notes lists the notes of the open project.");
        const next = change(structuredClone(cur));
        if (!next) return structuredClone(cur);
        const stored = await writeKeyed("notes", NoteSchema, map, id, { ...next, id }, "note");
        emit(NOTE_CHANGED, { projectId: stored.projectId, ...(stored.planId ? { planId: stored.planId } : {}), noteId: id, state: stored.state });
        if (stored.planId) announce(stored.planId, "notes");
        return structuredClone(stored);
      }),

    async briefOf(projectId) {
      const b = (await loadBriefs()).get(projectId);
      return b ? structuredClone(b) : undefined;
    },
    updateBrief: (projectId, change) =>
      enqueue(async () => {
        const map = await loadBriefs();
        const cur = map.get(projectId);
        const next = change(cur ? structuredClone(cur) : undefined);
        if (!next) return cur ? structuredClone(cur) : undefined;
        const stored = await writeKeyed("briefs", BriefSchema, map, projectId, { ...next, projectId }, "brief");
        emit(BRIEF_CHANGED, { projectId, what: "brief" });
        return structuredClone(stored);
      }),

    async refAdsOf(projectId) {
      return [...(await loadRefAds()).values()].filter((a) => a.projectId === projectId).sort(byAt).map((a) => structuredClone(a));
    },
    putRefAd: (ad) =>
      enqueue(async () => {
        const stored = await writeKeyed("refAds", RefAdSchema, await loadRefAds(), ad.id, ad, "reference ad");
        emit(BRIEF_CHANGED, { projectId: stored.projectId, what: "refAds" });
        return structuredClone(stored);
      }),
    updateRefAd: (id, change) =>
      enqueue(async () => {
        const map = await loadRefAds();
        const cur = map.get(id);
        if (!cur) throw new KernelError("NOT_FOUND", `No reference ad "${id}".`, "plan.refAds lists the reference ads of the open project.");
        const next = change(structuredClone(cur));
        if (!next) return structuredClone(cur);
        const stored = await writeKeyed("refAds", RefAdSchema, map, id, { ...next, id }, "reference ad");
        emit(BRIEF_CHANGED, { projectId: stored.projectId, what: "refAds" });
        return structuredClone(stored);
      }),
  };
}
