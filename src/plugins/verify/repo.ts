/**
 * The verify repository over `broll-verify` (stores `verdicts`, `examples`,
 * `calibrations`, keyPath `id`). Opened LAZILY (never in activate), the open
 * memoized and forgotten on failure; every record is parsed on read (a bad
 * one is warned about, skipped, kept) and on write (refused); ONE write lane.
 * Reads go to the database each time — the sets are small.
 */
import { z } from "zod";
import { KernelError } from "../../kernel/protocol/errors";
import { VerdictSchema, type Verdict } from "../../kernel/protocol/harness";
import type { PluginDatabase, PluginDbSchema } from "../../kernel/services/pluginDb";
import { CalibrationSchema, ExampleSchema, type Calibration, type Example } from "./model";

export const VERIFY_DB = "broll-verify";
export const VERIFY_DB_SCHEMA: PluginDbSchema = { version: 1, stores: { verdicts: { keyPath: "id" }, examples: { keyPath: "id" }, calibrations: { keyPath: "id" } } };

export interface VerifyRepoDeps {
  open(): Promise<PluginDatabase>;
  warn(text: string, detail?: string): void;
}

export interface VerifyRepo {
  /** oldest first */
  verdicts(): Promise<Verdict[]>;
  putVerdicts(v: Verdict[]): Promise<void>;
  examples(): Promise<Example[]>;
  putExamples(e: Example[]): Promise<void>;
  calibrations(): Promise<Calibration[]>;
  putCalibration(c: Calibration): Promise<void>;
}

type Store = "verdicts" | "examples" | "calibrations";
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createVerifyRepo(deps: VerifyRepoDeps): VerifyRepo {
  let db: Promise<PluginDatabase> | null = null;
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
      throw new KernelError("NOT_AVAILABLE", "The check store could not be opened.", `IndexedDB "${VERIFY_DB}": ${msg(e)}`);
    });
  };
  const read = async <T>(store: Store, schema: z.ZodType<T>): Promise<T[]> => {
    const out: T[] = [];
    for (const row of await (await database()).getAll(store)) {
      const r = schema.safeParse(row);
      if (r.success) out.push(r.data);
      else deps.warn(`a record in ${VERIFY_DB}/${store} does not match its schema — skipped (it stays in the store)`, z.prettifyError(r.error));
    }
    return out;
  };
  const write = <T>(store: Store, schema: z.ZodType<T>, rows: T[]): Promise<void> => {
    const parsed = rows.map((row) => {
      const r = schema.safeParse(row);
      if (!r.success) throw new KernelError("BAD_PARAMS", `The ${store.slice(0, -1)} does not match its schema and was not stored.`, z.prettifyError(r.error));
      return r.data;
    });
    const next = lane.then(async () => {
      const handle = await database();
      for (const row of parsed) await handle.put(store, row);
    });
    lane = next.catch(() => undefined);
    return next;
  };
  return {
    verdicts: async () => (await read("verdicts", VerdictSchema)).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)),
    putVerdicts: (v) => write("verdicts", VerdictSchema, v),
    examples: async () => (await read("examples", ExampleSchema)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)),
    putExamples: (e) => write("examples", ExampleSchema, e),
    calibrations: async () => (await read("calibrations", CalibrationSchema)).sort((a, b) => a.at - b.at),
    putCalibration: (c) => write("calibrations", CalibrationSchema, [c]),
  };
}
