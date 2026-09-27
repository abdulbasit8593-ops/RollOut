/**
 * React helpers of the key router. `useModal` pushes a modal key table while
 * the component is mounted and the spec is non-null (a dialog, the fullscreen
 * viewer, the palette): it pre-empts every surface below it. `surfaceAttr`
 * marks a surface's root element so the router can find it.
 */
import { useEffect } from "react";
import { pushModal, type ModalSpec } from "../kernel/registry/surfaces";

/**
 * Push `spec` while mounted and non-null. The spec is read when its id or
 * block flag changes; bindings read live state at press time (getState), so
 * they need no re-push. StrictMode's double mount pushes and pops its own
 * entry (tokened), leaving the stack right.
 */
export function useModal(spec: ModalSpec | null): void {
  const id = spec?.id ?? null;
  const block = spec?.block ?? false;
  useEffect(() => {
    if (!spec) return;
    return pushModal(spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, block]);
}

/** `<div {...surfaceAttr("canvas")}>` — the root of a key surface */
export function surfaceAttr(id: string): { "data-surface": string } {
  return { "data-surface": id };
}
