/**
 * What the Studio does when a canvas opens (the data plane R5, rebuild step
 * C7) — as little as it can:
 *
 * - the sequence list is PROJECT-scoped: `loadSequences()` runs only when
 *   the opened canvas belongs to another project than the one loaded last
 *   (a canvas switch inside a project re-reads nothing; the Processes
 *   history tail follows the same rule);
 * - the stale card-sequence sweep (`cleanupStaleCardSequences`) runs once
 *   per canvas per session, in an idle slice after the list is loaded, and
 *   only while that canvas is still the open one (else the next open of it
 *   tries again);
 * - the pool is NOT refreshed here: the canvas index announces
 *   `studio.poolChanged` on every switch, and that handler refreshes it.
 *
 * Pure over its deps (tests hand in fakes).
 */

export interface SequenceFeedDeps {
  /** read the ACTIVE project's sequences into the store */
  loadSequences(): Promise<void>;
  /** sweep the open canvas's stale card sequences; resolves with how many went */
  cleanup(): Promise<number>;
  /** the canvas open right now */
  openCanvasId(): string | null;
  /** an idle slice */
  idle(cb: () => void): void;
  info(msg: string): void;
  warn(msg: string, detail?: string): void;
}

export interface SequenceFeed {
  /** a canvas opened (its id and the project it belongs to, from the event's ctx) */
  canvasOpened(canvasId: string, projectId: string | undefined): void;
}

const NEVER = Symbol("never loaded");

export function createSequenceFeed(deps: SequenceFeedDeps): SequenceFeed {
  let loadedFor: string | undefined | typeof NEVER = NEVER;
  let loading: Promise<void> = Promise.resolve();
  /** canvases swept (or being swept) this session */
  const swept = new Set<string>();
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

  return {
    canvasOpened(canvasId, projectId) {
      if (projectId !== loadedFor) {
        loadedFor = projectId;
        loading = deps.loadSequences().catch((e) => {
          if (loadedFor === projectId) loadedFor = NEVER; // the next open reads again
          deps.warn("could not read the project's sequences — the next canvas open reads them again", why(e));
        });
      }
      if (swept.has(canvasId)) return;
      swept.add(canvasId);
      void loading.then(() =>
        deps.idle(() => {
          if (deps.openCanvasId() !== canvasId) {
            swept.delete(canvasId); // another canvas opened first: sweep this one on its next open
            return;
          }
          deps
            .cleanup()
            .then((n) => {
              if (n) deps.info(`swept ${n} stale card sequence(s)`);
            })
            .catch((e) => {
              swept.delete(canvasId);
              deps.warn("the stale card-sequence sweep failed — it runs again on the next open", why(e));
            });
        }),
      );
    },
  };
}

/** the browser's idle slice (a short timer where requestIdleCallback is missing) */
export function browserIdleSlice(cb: () => void): void {
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === "function") ric(() => cb(), { timeout: 2000 });
  else setTimeout(cb, 32);
}
