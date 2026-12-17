/**
 * The knowledge repository: every record in ONE plugin database,
 * `broll-knowledge` (stores `records` keyPath `id`, and `meta` keyPath `key`).
 * It follows the plan repository's rules:
 *
 *   lazy      the database opens on the first read or write, never during
 *             activate; a failed open answers NOT_AVAILABLE and the next call
 *             tries again.
 *   cached    the records are read once per session (`getAll`) and kept in
 *             memory; reads answer deep copies.
 *   checked   a record that does not parse is reported (`warn`) and skipped on
 *             read — never deleted — and refused (BAD_PARAMS) on write.
 *   one lane  writes run one at a time in call order; `update` reads, changes
 *             and writes inside the lane.
 *   announced every write emits `knowledge.changed { ids }` after it is stored.
 *
 * The first load seeds the starter pack once per install (`meta.starterSeeded`);
 * the seeded records are proposals like every import.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { KnowledgeRecordSchema, type KnowledgeRecord } from "../../kernel/protocol/harness";
import type { PluginDatabase, PluginDbSchema } from "../../kernel/services/pluginDb";
import type { StarterRule } from "./starter";

export const KNOWLEDGE_DB = "broll-knowledge";
export const KNOWLEDGE_DB_SCHEMA: PluginDbSchema = { version: 1, stores: { records: { keyPath: "id" }, meta: { keyPath: "key" } } };
export const KNOWLEDGE_CHANGED = "knowledge.changed";
export const STARTER_SEEDED = "starterSeeded";

export interface KnowledgeChangedPayload {
  ids: string[];
}

export interface KnowledgeRepoDeps {
  open(): Promise<PluginDatabase>;
  emit(name: typeof KNOWLEDGE_CHANGED, payload: KnowledgeChangedPayload): void;
  warn(text: string, detail?: string): void;
  /** the starter rules seeded on first load; omit for none */
  starter?: StarterRule[];
  now?(): number;
}

export interface KnowledgeRepo {
  /** every record, oldest first */
  all(): Promise<KnowledgeRecord[]>;
  get(id: string): Promise<KnowledgeRecord | undefined>;
  /** stores records (new or changed) as they are — callers set status and times; refused whole when one does not parse */
  put(records: KnowledgeRecord[]): Promise<void>;
  /** read, change and store records inside the write lane; `change` returns the next record, or null for no change; NOT_FOUND names the first missing id; returns the records now stored */
  update(ids: string[], change: (record: KnowledgeRecord, at: number) => KnowledgeRecord | null): Promise<KnowledgeRecord[]>;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const idOf = (row: unknown): string => (row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" ? (row as { id: string }).id : "(no id)");
const byCreated = (a: KnowledgeRecord, b: KnowledgeRecord) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

export function createKnowledgeRepo(deps: KnowledgeRepoDeps): KnowledgeRepo {
  const now = deps.now ?? Date.now;
  let db: Promise<PluginDatabase> | null = null;
  let records: Promise<Map<string, KnowledgeRecord>> | null = null;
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

  const announce = (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      deps.emit(KNOWLEDGE_CHANGED, { ids });
    } catch {
      /* the plugin is going away — the write itself is stored */
    }
  };

  const load = async (): Promise<Map<string, KnowledgeRecord>> => {
    const handle = await database();
    const map = new Map<string, KnowledgeRecord>();
    for (const row of await handle.getAll("records")) {
      const r = KnowledgeRecordSchema.safeParse(row);
      if (r.success) map.set(r.data.id, r.data);
      else deps.warn(`a record in ${KNOWLEDGE_DB}/records does not match its schema — skipped (it stays in the store)`, `${idOf(row)}: ${z.prettifyError(r.error)}`);
    }
    const seeded = await handle.get<{ key: string; value: unknown }>("meta", STARTER_SEEDED);
    if (!seeded && deps.starter && deps.starter.length > 0) {
      const at = now();
      const fresh: KnowledgeRecord[] = [];
      for (const s of deps.starter) {
        if (map.has(s.id)) continue; // a starter rule a person already has (even dropped) is never written again
        fresh.push(KnowledgeRecordSchema.parse({ ...s.draft, id: s.id, status: "proposed", createdAt: at, updatedAt: at }));
      }
      for (const rec of fresh) {
        await handle.put("records", rec);
        map.set(rec.id, rec);
      }
      await handle.put("meta", { key: STARTER_SEEDED, value: at });
    }
    return map;
  };

  /** single-flight, forgotten on failure (the next call reads again) */
  const loaded = (): Promise<Map<string, KnowledgeRecord>> => {
    if (records) return records;
    const p = load();
    records = p;
    p.catch(() => {
      if (records === p) records = null;
    });
    return p;
  };

  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const next = lane.then(job);
    lane = next.catch(() => undefined);
    return next;
  };

  const writeAll = async (map: Map<string, KnowledgeRecord>, list: KnowledgeRecord[]): Promise<void> => {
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
        map.set(rec.id, rec);
        done.push(rec.id);
      }
    } finally {
      announce(done);
    }
  };

  return {
    async all() {
      return [...(await loaded()).values()].sort(byCreated).map((r) => structuredClone(r));
    },
    async get(id) {
      const r = (await loaded()).get(id);
      return r ? structuredClone(r) : undefined;
    },
    put: (list) =>
      enqueue(async () => {
        await writeAll(await loaded(), list);
      }),
    update: (ids, change) =>
      enqueue(async () => {
        const map = await loaded();
        for (const id of ids) {
          if (!map.has(id)) throw new KernelError("NOT_FOUND", `No knowledge record "${id}".`, "knowledge.list lists the records.");
        }
        const at = now();
        const next: KnowledgeRecord[] = [];
        const result: KnowledgeRecord[] = [];
        for (const id of new Set(ids)) {
          const cur = map.get(id)!;
          const changed = change(structuredClone(cur), at);
          if (changed) {
            const stamped = { ...changed, updatedAt: at };
            next.push(stamped);
            result.push(stamped);
          } else result.push(cur);
        }
        await writeAll(map, next);
        return result.map((r) => structuredClone(map.get(r.id) ?? r));
      }),
  };
}
