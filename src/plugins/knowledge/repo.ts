/**
 * The knowledge repository: every record, brand pack and counter in ONE plugin
 * database, `broll-knowledge` v2 (stores `records` keyPath `id`, `meta` keyPath
 * `key`, and — since v2 — `brands` keyPath `id`; the upgrade only adds the new
 * store, every existing record stays). It follows the plan repository's rules:
 *
 *   lazy      the database opens on the first read or write, never during
 *             activate; a failed open answers NOT_AVAILABLE and the next call
 *             tries again.
 *   cached    records, brands and meta rows are read once per session
 *             (`getAll`) and kept in memory; reads answer deep copies.
 *   checked   a record or brand that does not parse is reported (`warn`) and
 *             skipped on read — never deleted — and refused (BAD_PARAMS) on
 *             write.
 *   one lane  writes run one at a time in call order; `update`, `updateBrand`
 *             and `updateMeta` read, change and write inside the lane.
 *   announced every write emits `knowledge.changed { ids, brands?, meta? }`
 *             after it is stored.
 *   settled   after every write of records (and once on the first load) the
 *             injected `reconcile` holds back the rules in force that disagree
 *             (`conflicts.ts`); the ids it holds back are kept in
 *             `meta.conflictMarks`.
 *
 * The first load seeds the starter pack once per install (`meta.starterSeeded`);
 * the seeded records are proposals like every import.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { BrandPackSchema, KnowledgeRecordSchema, type BrandPack, type KnowledgeRecord } from "../../kernel/protocol/harness";
import type { PluginDatabase, PluginDbSchema } from "../../kernel/services/pluginDb";
import type { StarterRule } from "./starter";

export const KNOWLEDGE_DB = "broll-knowledge";
export const KNOWLEDGE_DB_SCHEMA: PluginDbSchema = { version: 2, stores: { records: { keyPath: "id" }, meta: { keyPath: "key" }, brands: { keyPath: "id" } } };
export const KNOWLEDGE_CHANGED = "knowledge.changed";
export const STARTER_SEEDED = "starterSeeded";
/** the meta row holding the ids the code held back as a conflict */
export const CONFLICT_MARKS = "conflictMarks";

export interface KnowledgeChangedPayload {
  /** records that changed */
  ids: string[];
  /** brand packs that changed (their ids) */
  brands?: string[];
  /** meta rows that changed (their keys, e.g. ruleCounts) */
  meta?: string[];
}

export type Reconcile = (records: readonly KnowledgeRecord[], marked: readonly string[], at: number) => { changed: KnowledgeRecord[]; marked: string[] };

export interface KnowledgeRepoDeps {
  open(): Promise<PluginDatabase>;
  emit(name: typeof KNOWLEDGE_CHANGED, payload: KnowledgeChangedPayload): void;
  warn(text: string, detail?: string): void;
  /** the starter rules seeded on first load; omit for none */
  starter?: StarterRule[];
  /** run after every write of records: which statuses change because rules disagree; omit for none */
  reconcile?: Reconcile;
  now?(): number;
}

export interface KnowledgeRepo {
  /** every record, oldest first */
  all(): Promise<KnowledgeRecord[]>;
  get(id: string): Promise<KnowledgeRecord | undefined>;
  /** stores records (new or changed) as they are — callers set status and times; refused whole when one does not parse */
  put(records: KnowledgeRecord[]): Promise<void>;
  /** builds new records from the records stored now, inside the write lane (so two calls never both miss what the other adds), and stores them; returns them as stored */
  insert(build: (current: readonly KnowledgeRecord[], at: number) => KnowledgeRecord[]): Promise<KnowledgeRecord[]>;
  /** read, change and store records inside the write lane; `change` returns the next record, or null for no change; NOT_FOUND names the first missing id; returns the records now stored */
  update(ids: string[], change: (record: KnowledgeRecord, at: number) => KnowledgeRecord | null): Promise<KnowledgeRecord[]>;
  /** every brand pack, by name */
  brands(): Promise<BrandPack[]>;
  /** read, change and store ONE brand pack inside the write lane (`current` is undefined for a new id); null = no change; returns the pack now stored */
  updateBrand(id: string, change: (current: BrandPack | undefined, at: number) => BrandPack | null): Promise<BrandPack | undefined>;
  /** a meta row's value (a deep copy) */
  meta<T>(key: string): Promise<T | undefined>;
  /** read, change and store a meta row inside the write lane; null = no change; returns the value now stored */
  updateMeta<T>(key: string, change: (current: T | undefined, at: number) => T | null): Promise<T | undefined>;
}

interface State {
  records: Map<string, KnowledgeRecord>;
  brands: Map<string, BrandPack>;
  meta: Map<string, unknown>;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const idOf = (row: unknown): string => (row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" ? (row as { id: string }).id : "(no id)");
const byCreated = (a: KnowledgeRecord, b: KnowledgeRecord) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
const byName = (a: BrandPack, b: BrandPack) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function createKnowledgeRepo(deps: KnowledgeRepoDeps): KnowledgeRepo {
  const now = deps.now ?? Date.now;
  let db: Promise<PluginDatabase> | null = null;
  let state: Promise<State> | null = null;
  let lane: Promise<unknown> = Promise.resolve();

  const database = (): Promise<PluginDatabase> => {
    if (!db) {
      const p = Promise.resolve().then(() => deps.open());
      db = p;
      p.catch(() => {
        if (db === p) db = null;
      });
    }
    return db.catch((e: unknown) => {
      throw new KernelError("NOT_AVAILABLE", "The knowledge store could not be opened.", `IndexedDB "${KNOWLEDGE_DB}": ${message(e)}`);
    });
  };

  const announce = (payload: KnowledgeChangedPayload) => {
    if (payload.ids.length === 0 && !payload.brands?.length && !payload.meta?.length) return;
    try {
      deps.emit(KNOWLEDGE_CHANGED, payload);
    } catch {
      /* the plugin is going away — the write itself is stored */
    }
  };

  /** the reconcile step: stores the status changes and the marks; answers the ids it changed */
  const settle = async (handle: PluginDatabase, s: State, at: number): Promise<string[]> => {
    if (!deps.reconcile) return [];
    const before = (s.meta.get(CONFLICT_MARKS) as string[] | undefined) ?? [];
    const out = deps.reconcile([...s.records.values()], before, at);
    const done: string[] = [];
    for (const rec of out.changed) {
      const p = KnowledgeRecordSchema.safeParse(rec);
      if (!p.success) continue; // the reconcile only moves a status; a record that no longer parses stays as it is
      await handle.put("records", p.data);
      s.records.set(p.data.id, p.data);
      done.push(p.data.id);
    }
    if (out.marked.join("\n") !== before.join("\n")) {
      await handle.put("meta", { key: CONFLICT_MARKS, value: out.marked });
      s.meta.set(CONFLICT_MARKS, out.marked);
    }
    return done;
  };

  const load = async (): Promise<State> => {
    const handle = await database();
    const s: State = { records: new Map(), brands: new Map(), meta: new Map() };
    for (const row of await handle.getAll("records")) {
      const r = KnowledgeRecordSchema.safeParse(row);
      if (r.success) s.records.set(r.data.id, r.data);
      else deps.warn(`a record in ${KNOWLEDGE_DB}/records does not match its schema — skipped (it stays in the store)`, `${idOf(row)}: ${z.prettifyError(r.error)}`);
    }
    for (const row of await handle.getAll("brands")) {
      const b = BrandPackSchema.safeParse(row);
      if (b.success) s.brands.set(b.data.id, b.data);
      else deps.warn(`a brand pack in ${KNOWLEDGE_DB}/brands does not match its schema — skipped (it stays in the store)`, `${idOf(row)}: ${z.prettifyError(b.error)}`);
    }
    for (const row of await handle.getAll<{ key?: unknown; value?: unknown }>("meta")) {
      if (row && typeof row.key === "string") s.meta.set(row.key, row.value);
    }
    if (!s.meta.has(STARTER_SEEDED) && deps.starter && deps.starter.length > 0) {
      const at = now();
      const fresh: KnowledgeRecord[] = [];
      for (const st of deps.starter) {
        if (s.records.has(st.id)) continue; // a starter rule a person already has (even dropped) is never written again
        fresh.push(KnowledgeRecordSchema.parse({ ...st.draft, id: st.id, status: "proposed", createdAt: at, updatedAt: at }));
      }
      for (const rec of fresh) {
        await handle.put("records", rec);
        s.records.set(rec.id, rec);
      }
      await handle.put("meta", { key: STARTER_SEEDED, value: at });
      s.meta.set(STARTER_SEEDED, at);
    }
    announce({ ids: await settle(handle, s, now()) });
    return s;
  };

  /** single-flight, forgotten on failure (the next call reads again) */
  const loaded = (): Promise<State> => {
    if (state) return state;
    const p = load();
    state = p;
    p.catch(() => {
      if (state === p) state = null;
    });
    return p;
  };

  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const next = lane.then(job);
    lane = next.catch(() => undefined);
    return next;
  };

  const writeAll = async (s: State, list: KnowledgeRecord[], at: number): Promise<void> => {
    const parsed = list.map((r) => {
      const p = KnowledgeRecordSchema.safeParse(r);
      if (!p.success) throw new KernelError("BAD_PARAMS", "The record does not match its schema and was not stored.", `${idOf(r)}: ${z.prettifyError(p.error)}`);
      return p.data;
    });
    const handle = await database();
    const done: string[] = [];
    try {
      for (const rec of parsed) {
        await handle.put("records", rec);
        s.records.set(rec.id, rec);
        done.push(rec.id);
      }
      if (done.length > 0) done.push(...(await settle(handle, s, at)));
    } finally {
      announce({ ids: [...new Set(done)] });
    }
  };

  return {
    async all() {
      return [...(await loaded()).records.values()].sort(byCreated).map((r) => structuredClone(r));
    },
    async get(id) {
      const r = (await loaded()).records.get(id);
      return r ? structuredClone(r) : undefined;
    },
    put: (list) =>
      enqueue(async () => {
        await writeAll(await loaded(), list, now());
      }),
    insert: (build) =>
      enqueue(async () => {
        const s = await loaded();
        const at = now();
        const fresh = build([...s.records.values()].sort(byCreated).map((r) => structuredClone(r)), at);
        await writeAll(s, fresh, at);
        return fresh.map((r) => structuredClone(s.records.get(r.id) ?? r));
      }),
    update: (ids, change) =>
      enqueue(async () => {
        const s = await loaded();
        for (const id of ids) {
          if (!s.records.has(id)) throw new KernelError("NOT_FOUND", `No knowledge record "${id}".`, "knowledge.list lists the records.");
        }
        const at = now();
        const next: KnowledgeRecord[] = [];
        const result: KnowledgeRecord[] = [];
        for (const id of new Set(ids)) {
          const cur = s.records.get(id)!;
          const changed = change(structuredClone(cur), at);
          if (changed) {
            const stamped = { ...changed, updatedAt: at };
            next.push(stamped);
            result.push(stamped);
          } else result.push(cur);
        }
        await writeAll(s, next, at);
        return result.map((r) => structuredClone(s.records.get(r.id) ?? r));
      }),
    async brands() {
      return [...(await loaded()).brands.values()].sort(byName).map((b) => structuredClone(b));
    },
    updateBrand: (id, change) =>
      enqueue(async () => {
        const s = await loaded();
        const cur = s.brands.get(id);
        const at = now();
        const next = change(cur ? structuredClone(cur) : undefined, at);
        if (!next) return cur ? structuredClone(cur) : undefined;
        const p = BrandPackSchema.safeParse({ ...next, id, updatedAt: at });
        if (!p.success) throw new KernelError("BAD_PARAMS", "The brand pack does not match its schema and was not stored.", `${id}: ${z.prettifyError(p.error)}`);
        const handle = await database();
        await handle.put("brands", p.data);
        s.brands.set(id, p.data);
        announce({ ids: [], brands: [id] });
        return structuredClone(p.data);
      }),
    async meta<T>(key: string) {
      const v = (await loaded()).meta.get(key);
      return v === undefined ? undefined : (structuredClone(v) as T);
    },
    updateMeta: <T>(key: string, change: (current: T | undefined, at: number) => T | null) =>
      enqueue(async () => {
        const s = await loaded();
        const cur = s.meta.get(key) as T | undefined;
        const next = change(cur === undefined ? undefined : structuredClone(cur), now());
        if (next === null) return cur === undefined ? undefined : structuredClone(cur);
        const handle = await database();
        await handle.put("meta", { key, value: next });
        s.meta.set(key, next);
        announce({ ids: [], meta: [key] });
        return structuredClone(next);
      }),
  };
}
