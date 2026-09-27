/**
 * The mounted Navigator's node-search field, as a handle the key router's
 * `nav.focusSearch` binding (tab:canvas, src/shortcuts/coreSurfaces.ts) acts
 * on. The panel sets it on mount and clears it on unmount, so `/` is "mine"
 * only while the Navigator is open — with no panel the binding answers null
 * and the key is not consumed. A module handle, not a store: nothing renders
 * from it.
 */

/** the part of an input the handle uses (tests pass a plain object) */
export interface SearchFieldLike {
  focus(): void;
  select(): void;
  isConnected?: boolean;
}

let field: SearchFieldLike | null = null;

/** the panel's ref: set on mount, null on unmount (an older panel's clear never removes a newer one's field) */
export function setNavigatorSearch(next: SearchFieldLike | null, prev?: SearchFieldLike | null): void {
  if (next) field = next;
  else if (!prev || field === prev) field = null;
}

/** is a Navigator search field mounted? */
export function hasNavigatorSearch(): boolean {
  return !!field && field.isConnected !== false;
}

/** focus + select the node search; false when no Navigator is open */
export function focusNavigatorSearch(): boolean {
  if (!hasNavigatorSearch()) return false;
  field!.focus();
  field!.select();
  return true;
}
