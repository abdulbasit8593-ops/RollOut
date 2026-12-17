/**
 * Undo providers (FP2-4): Ctrl+Z used to be hard-wired to the canvas's
 * history. A PROVIDER is a surface that keeps its own past / future — the
 * canvas, the Studio timeline — and says which views it owns. `history.undo`
 * asks the provider of the ACTIVE KEY SURFACE (the one last clicked or
 * focused; src/kernel/registry/surfaces.ts `historyOf` walks its declared
 * chain), and falls back to the provider of the focused view when no surface
 * names one (an agent or the palette with nothing active). The app injects
 * both answers — the kernel never reads a store. Pure registry: no React, no DOM.
 *
 * `undo` / `redo` take who asked (`{ source }`, filled by history.undo / history.redo from the dispatch): a provider
 * may refuse a source by throwing (the plan's refuses all but a person's — ui / keyboard); the canvas and the Studio
 * ignore it.
 */
import type { CommandSource } from "../protocol/commands";
import { historyOf } from "./surfaces";

/** who asked for an undo / redo: the source of the history.undo / history.redo dispatch */
export interface HistoryAsk {
  source?: CommandSource;
}

export interface HistoryProvider {
  /** e.g. "canvas", "studio" */
  id: string;
  /** the app views (tab ids) this provider owns: the fallback when no key surface names a history */
  views: string[];
  canUndo(): boolean;
  canRedo(): boolean;
  /** returns true when something was undone; may throw a KernelError to refuse the asker (nothing changes then) */
  undo(ask?: HistoryAsk): boolean;
  redo(ask?: HistoryAsk): boolean;
}

/** how the registry learns where the user is: the focused view, and (optionally) the active key surface */
export interface HistoryFocus {
  view: () => string;
  surface?: () => string | null;
}

const providers = new Map<string, HistoryProvider>();
const DEFAULT_FOCUS: HistoryFocus = { view: () => "canvas" };
let focus: HistoryFocus = DEFAULT_FOCUS;

export function registerHistoryProvider(p: HistoryProvider): () => void {
  providers.set(p.id, p);
  return () => {
    if (providers.get(p.id) === p) providers.delete(p.id);
  };
}

/** the app tells the registry how to learn the focused view (a plain function, the old form) or the view AND the active surface */
export function configureHistoryFocus(f: (() => string) | HistoryFocus): void {
  focus = typeof f === "function" ? { view: f } : f;
}

export function listHistoryProviders(): HistoryProvider[] {
  return [...providers.values()];
}

function byView(view: string): HistoryProvider | null {
  return [...providers.values()].find((p) => p.views.includes(view)) ?? null;
}

/**
 * The provider that answers Ctrl+Z. `surfaceId` = whose history (the key
 * router passes the surface that owned the key); omitted = the active surface.
 * A surface whose chain NAMES a provider gets that one or nothing — never
 * another surface's history. No surface or no name: the focused view's provider.
 */
export function focusedHistory(surfaceId?: string): HistoryProvider | null {
  const view = focus.view();
  const sid = surfaceId ?? focus.surface?.() ?? null;
  const pid = sid ? historyOf(sid, view) : null;
  if (pid) return providers.get(pid) ?? null;
  return byView(view);
}

export function resetHistoryProviders(): void {
  providers.clear();
  focus = DEFAULT_FOCUS;
}
