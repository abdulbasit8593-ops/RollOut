/**
 * Undo providers (FP2-4): Ctrl+Z used to be hard-wired to the canvas's
 * history. A PROVIDER is a surface that keeps its own past / future — the
 * canvas, the Studio timeline — and says which views it owns. `history.undo`
 * asks the provider of the focused view (the app injects "which view is
 * focused" — the kernel never reads a store). Pure registry: no React, no DOM.
 */
export interface HistoryProvider {
  /** e.g. "canvas", "studio" */
  id: string;
  /** the app views (tab ids) this provider owns */
  views: string[];
  canUndo(): boolean;
  canRedo(): boolean;
  /** returns true when something was undone */
  undo(): boolean;
  redo(): boolean;
}

const providers = new Map<string, HistoryProvider>();
let focusedView: () => string = () => "canvas";

export function registerHistoryProvider(p: HistoryProvider): () => void {
  providers.set(p.id, p);
  return () => {
    if (providers.get(p.id) === p) providers.delete(p.id);
  };
}

/** the app tells the registry how to learn the focused view (a plain function, so tests can stub it) */
export function configureHistoryFocus(fn: () => string): void {
  focusedView = fn;
}

export function listHistoryProviders(): HistoryProvider[] {
  return [...providers.values()];
}

/** the provider owning the focused view; null when none claims it */
export function focusedHistory(): HistoryProvider | null {
  const view = focusedView();
  return [...providers.values()].find((p) => p.views.includes(view)) ?? null;
}

export function resetHistoryProviders(): void {
  providers.clear();
  focusedView = () => "canvas";
}
