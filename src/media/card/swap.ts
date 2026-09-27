/**
 * Decode before swap (the media standard R2): a card's `<img>` changes its
 * src only after the NEW picture decoded, so a tier change, a grade arrival
 * or a thumbnail arrival never paints an empty frame.
 *
 * `set(url)` names the target; `decode(url)` (in the app: `new Image()` +
 * `img.decode()`) must resolve before `shown` becomes it. A newer target makes
 * an older decode stale (its result is ignored). A failed decode keeps the
 * previous picture and reports the url in `failed` (the card's onError path:
 * the colour stays, a repair may be declared).
 *
 * `initialShown` starts the swap ON a picture that decoded before (a card
 * body that remounts — a sequence card's deck poster on a still ↔ live swap
 * — shows it at once instead of one empty frame while it decodes again).
 *
 * Pure: the decoder is injected.
 */

export interface SwapState {
  /** what the `<img>` shows now */
  shown: string | null;
  /** the url being decoded (null when shown is current) */
  target: string | null;
  /** the last target whose decode failed */
  failed: string | null;
}

export interface Swap {
  set(url: string | null): void;
  get(): Readonly<SwapState>;
  subscribe(cb: () => void): () => void;
  dispose(): void;
}

export function createSwap(decode: (url: string) => Promise<unknown>, initialShown: string | null = null): Swap {
  let state: SwapState = { shown: initialShown, target: null, failed: null };
  const subs = new Set<() => void>();
  let token = 0;
  let disposed = false;

  const commit = (next: SwapState) => {
    state = next;
    for (const cb of subs) cb();
  };

  return {
    set(url) {
      if (disposed) return;
      if (url === null) {
        token++;
        if (state.shown !== null || state.target !== null || state.failed !== null) commit({ shown: null, target: null, failed: null });
        return;
      }
      if (url === state.target) return;
      if (url === state.shown) {
        // back to what is on screen: any decode in flight is stale now
        token++;
        if (state.target !== null) commit({ ...state, target: null });
        return;
      }
      const mine = ++token;
      commit({ ...state, target: url });
      let p: Promise<unknown>;
      try {
        p = Promise.resolve(decode(url));
      } catch (e) {
        p = Promise.reject(e);
      }
      p.then(
        () => {
          if (disposed || mine !== token) return;
          commit({ shown: url, target: null, failed: null });
        },
        () => {
          if (disposed || mine !== token) return;
          commit({ shown: state.shown, target: null, failed: url });
        },
      );
    },
    get: () => state,
    subscribe(cb) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    dispose() {
      disposed = true;
      token++;
      subs.clear();
    },
  };
}
