/**
 * How many runs a GENERATOR has in flight — the "2 running" chip on its
 * header (the node standard, F3). A generator is never in a run's `nodeIds`
 * (its runs name the fresh result cards, so Run stays clickable while a batch
 * works — the status standard), which means the card's own status is always
 * idle and it shows no status pill. The count comes from the run registry
 * instead:
 *
 * - `noteGeneratorRun(runId, genId)` — the engine records which generator a
 *   run belongs to the moment it creates the run (the request's
 *   `target.generatorId`); nothing is guessed from the canvas.
 * - The registry's batch listener re-counts (queued / running per generator)
 *   and names only the generators whose count changed; a finished run leaves
 *   the table.
 * - The count reaches the card as a PLUGIN FACT (`registerNodeFacts`,
 *   `facts.ext["gen.runs"]`, only on the provider's generator types), so the
 *   one card whose count moved re-renders — never a subscription per card.
 *   The chips function `gen.modelChip` (modelChip.ts) draws it.
 *
 * Pure core: `countGeneratorRuns` over (runId → genId, a status lookup).
 */
import { isTerminal } from "../../kernel/protocol/status";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { registerNodeFacts } from "../../state/canvasIndex";

/** the plugin-facts key the count rides under (`facts.ext[GEN_RUNS_FACTS]`) */
export const GEN_RUNS_FACTS = "gen.runs";

export interface GenRunCount {
  running: number;
  queued: number;
}

/** runId → the generator it runs for (only runs still in flight) */
const owner = new Map<string, string>();
let counts: ReadonlyMap<string, GenRunCount> = new Map();
const listeners = new Set<(genIds: readonly string[]) => void>();

/** Count the in-flight runs per generator (pure): `statusOf` answers a run's status, undefined when it is unknown. */
export function countGeneratorRuns(owners: ReadonlyMap<string, string>, statusOf: (runId: string) => string | undefined): Map<string, GenRunCount> {
  const out = new Map<string, GenRunCount>();
  for (const [runId, genId] of owners) {
    const s = statusOf(runId);
    if (s !== "running" && s !== "queued") continue;
    const c = out.get(genId) ?? { running: 0, queued: 0 };
    if (s === "running") c.running++;
    else c.queued++;
    out.set(genId, c);
  }
  return out;
}

const same = (a: GenRunCount | undefined, b: GenRunCount | undefined) => a?.running === b?.running && a?.queued === b?.queued;

function recount(): void {
  const statusOf = (runId: string) => runRegistry.getRun(runId)?.status;
  // a finished (or forgotten) run leaves the table: it can never count again
  for (const runId of [...owner.keys()]) {
    const s = statusOf(runId);
    if (s === undefined || isTerminal(s)) owner.delete(runId);
  }
  const next = countGeneratorRuns(owner, statusOf);
  const changed: string[] = [];
  for (const id of new Set([...counts.keys(), ...next.keys()])) if (!same(counts.get(id), next.get(id))) changed.push(id);
  counts = next;
  if (changed.length) for (const l of [...listeners]) l(changed);
}

/** A run was created for `genId` (the engine's openRun, from the request's target). */
export function noteGeneratorRun(runId: string, genId: string): void {
  owner.set(runId, genId);
  recount();
}

/** A generator's in-flight runs (zero when none). */
export function generatorRuns(genId: string): GenRunCount {
  return counts.get(genId) ?? { running: 0, queued: 0 };
}

/** "2 running" / "1 queued" / "2 running · 1 queued"; null when nothing is in flight (pure). */
export function runCountLabel(c: GenRunCount | undefined): string | null {
  if (!c) return null;
  const parts = [c.running > 0 ? `${c.running} running` : "", c.queued > 0 ? `${c.queued} queued` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Hear which generators' counts changed (tests; the facts provider below). */
export function onGeneratorRunsChanged(cb: (genIds: readonly string[]) => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

/** the generator types the fact is armed on (one entry per arming provider; the facts provider reads it live) */
const armedTypes: string[] = [];
let disarm: (() => void) | null = null;

/**
 * Arm the count as plugin facts on these generator types (a provider's image and video generator ids). ONE facts
 * provider serves every arming provider (two providers may be registered at once); it and the registry listener
 * live while any arming does. Returns the disposer (the provider deactivating).
 */
export function armGeneratorRunFacts(types: readonly string[]): () => void {
  armedTypes.push(...types);
  if (!disarm) {
    const offRegistry = runRegistry.subscribeNodes(() => recount());
    const offFacts = registerNodeFacts({
      id: GEN_RUNS_FACTS,
      types: armedTypes,
      subscribe: (cb) => onGeneratorRunsChanged((ids) => cb(ids)),
      // a card with nothing in flight carries no fact (an idle canvas holds no gen.runs objects)
      get: (node) => {
        const c = counts.get(node.id);
        return c ? { running: c.running, queued: c.queued } : undefined;
      },
    });
    disarm = () => {
      offFacts();
      offRegistry();
    };
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const t of types) {
      const i = armedTypes.indexOf(t);
      if (i >= 0) armedTypes.splice(i, 1);
    }
    if (armedTypes.length === 0) {
      disarm?.();
      disarm = null;
    }
  };
}

/** Tests only: forget every recorded run. */
export function resetGeneratorRuns(): void {
  owner.clear();
  counts = new Map();
}
