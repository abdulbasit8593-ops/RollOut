/**
 * The Storyboard tab's refresh signal. A tab component unmounts on every tab
 * switch, so what must outlive it lives in a store: `version` moves whenever
 * the open project's plans may have changed (`plan.changed`, a project
 * switch — wired in activate), and the tab reads `plan.list` again when it
 * moves. Activation itself reads nothing.
 */
import { create } from "zustand";

interface PlanFeed {
  version: number;
  bump(): void;
}

export const usePlanFeed = create<PlanFeed>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
}));
