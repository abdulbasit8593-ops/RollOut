/**
 * The mounted Knowledge tab's search field, as a handle the `knowledge.view`
 * surface's `/` binding acts on. The view sets it on mount and clears it on
 * unmount, so `/` is "mine" only while the tab is open. A module handle, not
 * a store: nothing renders from it.
 */
export interface SearchFieldLike {
  focus(): void;
  select(): void;
  isConnected?: boolean;
}

let field: SearchFieldLike | null = null;

export function setKnowledgeSearch(next: SearchFieldLike | null, prev?: SearchFieldLike | null): void {
  if (next) field = next;
  else if (!prev || field === prev) field = null;
}

export function hasKnowledgeSearch(): boolean {
  return !!field && field.isConnected !== false;
}

export function focusKnowledgeSearch(): boolean {
  if (!field || field.isConnected === false) return false;
  field.focus();
  field.select();
  return true;
}
