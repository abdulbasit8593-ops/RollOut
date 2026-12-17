/**
 * The Knowledge tab's UI state. A tab component unmounts on every tab switch,
 * so what must outlive it lives here: the refresh `version` (moves on
 * `knowledge.changed`), the view and filters, which rows are ticked, which
 * row the detail pane shows, the brand the Brands view shows, and the ids the
 * A / D keys act on. Nothing in it is knowledge itself — the records are read
 * through `knowledge.list`, the brands through `knowledge.brands`.
 */
import { create } from "zustand";
import type { KnowledgeRecord } from "../../../kernel/protocol/harness";

/** inbox = every proposal; lessons = the proposals made from a mark, note or verdict; all = every record; conflicts = rules that disagree; brands = brand packs and product truth */
export type KnowledgeMode = "inbox" | "lessons" | "all" | "conflicts" | "brands";

export interface KnowledgeFilters {
  kind: "" | KnowledgeRecord["kind"];
  status: "" | KnowledgeRecord["status"];
  level: "" | KnowledgeRecord["scope"]["level"];
  binding: "" | KnowledgeRecord["binding"]["kind"];
  query: string;
}

export const NO_FILTERS: KnowledgeFilters = { kind: "", status: "", level: "", binding: "", query: "" };

interface KnowledgeUi {
  version: number;
  bump(): void;
  mode: KnowledgeMode;
  setMode(v: KnowledgeMode): void;
  filters: KnowledgeFilters;
  setFilters(f: Partial<KnowledgeFilters>): void;
  checked: string[];
  setChecked(ids: string[]): void;
  focusId: string | null;
  setFocus(id: string | null): void;
  /** the brand the Brands view shows (its id) */
  brandId: string | null;
  setBrandId(id: string | null): void;
  /** the ids the keyboard's A / D act on (proposals only) — written by the view */
  keyTargets: string[];
  setKeyTargets(ids: string[]): void;
}

export const useKnowledgeUi = create<KnowledgeUi>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
  mode: "inbox",
  setMode: (mode) => set({ mode, checked: [] }),
  filters: NO_FILTERS,
  setFilters: (f) => set((s) => ({ filters: { ...s.filters, ...f } })),
  checked: [],
  setChecked: (checked) => set({ checked }),
  focusId: null,
  setFocus: (focusId) => set({ focusId }),
  brandId: null,
  setBrandId: (brandId) => set({ brandId }),
  keyTargets: [],
  setKeyTargets: (keyTargets) => set({ keyTargets }),
}));
