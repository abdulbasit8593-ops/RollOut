/**
 * The plan repository: the plans of record, their takes and their marks in
 * ONE plugin database, `broll-production` (stores `plans`, `takes`, `marks`,
 * keyPath `id`). How it behaves:
 *
 *   lazy      the database opens on the first read or write, never during
 *             activate (a host without IndexedDB still activates); a failed
 *             open answers NOT_AVAILABLE and the next call tries again.
 *   cached    each store is read ONCE per session (`getAll`, no index
 *             queries) and kept in memory per plan; reads answer from the
 *             cache as deep copies, so a caller may change what it got.
 *   checked   every record is parsed with its schema on read — one that does
 *             not parse is reported (`warn`) and skipped, never deleted — and
 *             on write, where a record that does not parse is refused
 *             (BAD_PARAMS) so nothing unreadable is ever stored.
 *   one lane  writes run one at a time in call order; `updatePlan` reads,
 *             changes and writes a plan inside that lane, so two commands that
 *             change one plan at once never lose each other's change.
 *   announced every write emits `plan.changed { planId, what }` after it is
 *             stored ("plan" | "takes" | "marks" | "gates").
 *
 * `putPlan` bumps `rev` (never below the stored one) and sets `updatedAt`.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { MarkSchema, PlanSchema, TakeSchema, type Mark, type Plan, type Take } from "../../kernel/protocol/harness";
import type { PluginDatabase, PluginDbSchema } from "../../kernel/services/pluginDb";

export const PRODUCTION_DB = "broll-production";
export const PRODUCTION_DB_SCHEMA: PluginDbSchema = { version: 1, stores: { plans: { keyPath: "id" }, takes: { keyPath: "id" }, marks: { keyPath: "id" } } };

/** The one event the plan store emits, after every write. */
export const PLAN_CHANGED = "plan.changed";
export const PLAN_CHANGES = ["plan", "takes", "marks", "gates"] as const;
export type PlanChange = (typeof PLAN_CHANGES)[number];
export interface PlanChangedPayload {
  planId: string;
  what: PlanChange;
}

export interface PlanRepoDeps {
  /** opens the database (the plugin passes `ctx.databases.open(PRODUCTION_DB, PRODUCTION_DB_SCHEMA)`) */
  open(): Promise<PluginDatabase>;
  /** announces a write (the plugin passes `ctx.events.emit`) */
  emit(name: typeof PLAN_CHANGED, payload: PlanChangedPayload): void;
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
}

type Store = "plans" | "takes" | "marks";
type Grouped<T> = Map<string, Map<string, T>>;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const idOf = (row: unknown): string => (row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" ? (row as { id: string }).id : "(no id)");

function parseOrRefuse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new KernelError("BAD_PARAMS", `The ${what} does not match its schema and was not stored.`, `${idOf(value)}: ${z.prettifyError(r.error)}`);
  return r.data;
}

const byCreated = (a: { createdAt: number; id: string }, b: { createdAt: number; id: string }) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export function createPlanRepo(deps: PlanRepoDeps): PlanRepo {
  const now = deps.now ?? Date.now;
  let db: Promise<PluginDatabase> | null = null;
  let plans: Promise<Map<string, Plan>> | null = null;
  let takes: Promise<Grouped<Take>> | null = null;
  let marks: Promise<Grouped<Mark>> | null = null;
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
  const loadPlans = () =>
    memo(
      () => plans,
      (p) => (plans = p),
      async () => new Map((await readAll("plans", PlanSchema)).map((p) => [p.id, p])),
    );
  const loadTakes = () => memo(() => takes, (p) => (takes = p), () => grouped("takes", TakeSchema));
  const loadMarks = () => memo(() => marks, (p) => (marks = p), () => grouped("marks", MarkSchema));

  /** writes run one at a time, in call order; a failed write never blocks the next */
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const next = lane.then(job);
    lane = next.catch(() => undefined);
    return next;
  };
  const announce = (planId: string, what: PlanChange) => {
    try {
      deps.emit(PLAN_CHANGED, { planId, what });
    } catch {
      /* the plugin is going away — the write itself is stored */
    }
  };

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
  };
}
