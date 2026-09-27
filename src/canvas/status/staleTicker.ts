/**
 * The stale ticker (the node status standard, S4): "stalled" is derived, not
 * stored — a running run with no heartbeat for 2 min. The kernel registry
 * holds no timer, so the APP calls `refreshStale()` every 15 s — but ONLY
 * while runs exist: the interval starts on `run.created` and stops the
 * moment the registry has no active run (idle means idle — an empty
 * registry holds no timer at all). `refreshStale` notifies only the nodes
 * whose flag flipped, so a tick with nothing stalled renders nothing.
 *
 * Armed once by the app's host wiring (src/plugins/hostWiring.ts); tests
 * build their own with injected timers.
 */
import type { EventHub } from "../../kernel/events/hub";
import type { RunRegistry } from "../../kernel/runs/runRegistry";

export const STALE_TICK_MS = 15_000;

export interface StaleTickerDeps {
  registry: Pick<RunRegistry, "getRuns" | "refreshStale">;
  hub: Pick<EventHub, "on">;
  intervalMs?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
}

export interface StaleTicker {
  /** true while the interval exists */
  armed(): boolean;
  dispose(): void;
}

export function createStaleTicker(deps: StaleTickerDeps): StaleTicker {
  const every = deps.intervalMs ?? STALE_TICK_MS;
  const set = deps.setInterval ?? ((fn: () => void, ms: number) => globalThis.setInterval(fn, ms));
  const clear = deps.clearInterval ?? ((id: unknown) => globalThis.clearInterval(id as ReturnType<typeof globalThis.setInterval>));
  let timer: unknown = null;
  const hasActive = () => deps.registry.getRuns().active.length > 0;
  const stop = () => {
    if (timer === null) return;
    clear(timer);
    timer = null;
  };
  const tick = () => {
    if (!hasActive()) return stop();
    deps.registry.refreshStale();
  };
  const start = () => {
    if (timer !== null) return;
    timer = set(tick, every);
    // a Node test process must never be held open by the ticker
    (timer as { unref?: () => void } | null)?.unref?.();
  };
  const offs = [
    deps.hub.on("run.created", () => start()),
    deps.hub.on("run.finished", () => {
      if (!hasActive()) stop();
    }),
  ];
  if (hasActive()) start(); // armed after runs already began (a hot reload)
  return {
    armed: () => timer !== null,
    dispose() {
      for (const off of offs) off();
      stop();
    },
  };
}

let appTicker: StaleTicker | null = null;

/** The app's one ticker over the app registry and hub. Idempotent; returns the disposer. */
export function armStaleTicker(deps: StaleTickerDeps): () => void {
  if (!appTicker) appTicker = createStaleTicker(deps);
  return () => {
    appTicker?.dispose();
    appTicker = null;
  };
}
