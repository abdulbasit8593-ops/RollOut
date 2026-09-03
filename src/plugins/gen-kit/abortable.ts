/**
 * Two tiny helpers so every sleep in the generation stack can be interrupted
 * by the owner's AbortSignal (Phase 4). A bare `setTimeout` promise cannot be
 * cancelled — the poll loop and the placeholder painters use these instead.
 */
import { cancelledError } from "../../gen/flow/flowTypes";

/** Throw CANCELLED right away when the signal is already aborted. */
export function throwIfAborted(signal: AbortSignal | undefined, where?: string): void {
  if (signal?.aborted) throw cancelledError(where ? `aborted before ${where}` : undefined);
}

/** Sleep `ms`, but reject CANCELLED the instant the signal aborts (timer cleared either way). */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal, "the sleep");
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError("aborted during a sleep"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
