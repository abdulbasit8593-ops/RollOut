/**
 * KernelApi (Phase 4, P4.2) — the one object an agent, a plugin host or a
 * gateway talks to: dispatch a command, subscribe to events, read/cancel
 * runs, and `getSnapshot()` — the ONE JSON that says where the app is right
 * now. The kernel folder may not import slices, so the app-specific readers
 * (project, graph, engine mode, queue pressure…) are INJECTED as providers;
 * src/commands/kernelWiring.ts assembles the real one at module evaluation.
 */
import type { CommandBus, DispatchOptions } from "./commands/bus";
import type { CommandResult } from "./protocol/commands";
import type { EventHub, Listener } from "./events/hub";
import type { EventPattern } from "./protocol/events";
import type { RunRegistry, RunView } from "./runs/runRegistry";
import type { MediaStats } from "./media/mediaService";
import type { SpendBook } from "./spend/spendBook";

export interface KernelSnapshot {
  project: { id: string | null; name?: string };
  /** the compact graph of the open canvas (graph.get), or null when none is open */
  canvas: unknown | null;
  /** active runs only — the ring of finished runs is getRuns().recent */
  runs: RunView[];
  engineMode: string;
  testMode: boolean;
  queue: { running: number; queued: number };
  /** the status-bar busy counter (gen + ingest) */
  pending: number;
  ingest: { pending: number };
  /** the media plane instruments (Phase 5): URLs, bytes, probe cache, video slots */
  media: MediaStats;
  schemaVersion: number;
  /** epoch ms when this snapshot was taken */
  when: number;
}

export interface KernelProviders {
  project(): { id: string | null; name?: string };
  canvas(): unknown | null;
  engineMode(): string;
  testMode(): boolean;
  queue(): { running: number; queued: number };
  pending(): number;
  ingest(): { pending: number };
  media(): MediaStats;
  schemaVersion: number;
}

export interface KernelApi {
  dispatch(name: string, params?: unknown, opts?: DispatchOptions): Promise<CommandResult>;
  on(pattern: EventPattern, cb: Listener): () => void;
  getRuns: RunRegistry["getRuns"];
  cancelRun: RunRegistry["cancelRun"];
  getSnapshot(): KernelSnapshot;
  /** the ONE spend book (core change 3): the amounts a person approved this session; the bus's spend gate draws on it */
  readonly spend: SpendBook;
}

export function createKernel(deps: { bus: CommandBus; hub: EventHub; runs: RunRegistry; providers: KernelProviders }): KernelApi {
  const { bus, hub, runs, providers: p } = deps;
  return {
    dispatch: (name, params, opts) => bus.dispatch(name, params, opts),
    on: (pattern, cb) => hub.on(pattern, cb),
    getRuns: (o) => runs.getRuns(o),
    cancelRun: (id) => runs.cancelRun(id),
    spend: bus.spend, // the bus's book IS the kernel's: one per bus, and the app has one bus
    getSnapshot: () => ({
      project: p.project(),
      canvas: p.canvas(),
      runs: runs.getRuns().active,
      engineMode: p.engineMode(),
      testMode: p.testMode(),
      queue: p.queue(),
      pending: p.pending(),
      ingest: p.ingest(),
      media: p.media(),
      schemaVersion: p.schemaVersion,
      when: Date.now(),
    }),
  };
}
