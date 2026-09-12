/**
 * The Studio layout store (2026-09-13): the current tree, which preset it
 * came from (null once the user dragged a divider or swapped panes), and
 * the per-user persistence (localStorage — a layout is a preference, like
 * the dock width; it never enters a project). Every mutation is a command
 * (`studio.setLayout` / `studio.setSplit` / `studio.swapPanes`); a divider
 * drag keeps its live fraction in the view and commits once on release.
 */
import { create } from "zustand";
import { DEFAULT_LAYOUT_ID, dragDivider, presetById, setSplitSizes, swapPanes, validateLayout, type LayoutNode, type PaneId } from "./model";

const KEY = "bcv:studio-layout";

interface Stored {
  presetId: string | null;
  root: LayoutNode;
}

function load(): Stored {
  const fallback: Stored = { presetId: DEFAULT_LAYOUT_ID, root: presetById(DEFAULT_LAYOUT_ID)!.root };
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const s = JSON.parse(raw) as Stored;
    if (!s || typeof s !== "object" || !s.root || validateLayout(s.root)) return fallback;
    const preset = typeof s.presetId === "string" ? presetById(s.presetId) : undefined;
    if (preset) return { presetId: preset.id, root: preset.root }; // a preset follows its CURRENT definition (presets improve; a custom tree stays the user's)
    return { presetId: null, root: s.root };
  } catch {
    return fallback;
  }
}

function persist(s: Stored): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode etc. — the layout just does not persist */
  }
}

export interface StudioLayoutState extends Stored {
  setPreset: (id: string) => void;
  setSplit: (path: number[], sizes: number[]) => void;
  drag: (path: number[], index: number, delta: number) => void;
  swap: (a: PaneId, b: PaneId) => void;
  /** tests */
  reset: () => void;
}

export const useStudioLayout = create<StudioLayoutState>((set, get) => ({
  ...load(),
  setPreset: (id) => {
    const p = presetById(id);
    if (!p) throw new Error(`no layout preset "${id}"`);
    const next = { presetId: p.id, root: p.root };
    persist(next);
    set(next);
  },
  setSplit: (path, sizes) => {
    const next = { presetId: null, root: setSplitSizes(get().root, path, sizes) };
    persist(next);
    set(next);
  },
  drag: (path, index, delta) => {
    const next = { presetId: null, root: dragDivider(get().root, path, index, delta) };
    persist(next);
    set(next);
  },
  swap: (a, b) => {
    const next = { presetId: null, root: swapPanes(get().root, a, b) };
    persist(next);
    set(next);
  },
  reset: () => {
    const next = { presetId: DEFAULT_LAYOUT_ID, root: presetById(DEFAULT_LAYOUT_ID)!.root };
    persist(next);
    set(next);
  },
}));
