/**
 * The Docs Hub's tiny store — a hand-rolled pub/sub the view reads through
 * useSyncExternalStore. The state object is replaced wholesale on every set,
 * so the snapshot is referentially stable between changes.
 */
import type { DocEntry, DocHit } from "../../kernel/docs/docsIndex";

export interface DocsHubGroup {
  id: string;
  title: string;
  /** the manifest version — the sidebar badge (plugin groups only) */
  version?: string;
  pages: { id: string; title: string }[];
}

export interface DocsHubState {
  entries: DocEntry[];
  groups: DocsHubGroup[];
  selectedId: string | null;
  /** a heading slug to scroll to after the next render (docsHub.open, in-page links) */
  pendingSlug: string | null;
  query: string;
  hits: DocHit[];
  indexedAt: number;
}

const empty = (): DocsHubState => ({ entries: [], groups: [], selectedId: null, pendingSlug: null, query: "", hits: [], indexedAt: 0 });

let state: DocsHubState = empty();
const subs = new Set<() => void>();

export const getDocsHub = (): DocsHubState => state;

export function setDocsHub(partial: Partial<DocsHubState>): void {
  state = { ...state, ...partial };
  for (const f of [...subs]) f();
}

export function subscribeDocsHub(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

/** Tests / deactivate. */
export function resetDocsHub(): void {
  state = empty();
  for (const f of [...subs]) f();
}
