/**
 * React helpers of the key router. `useModal` pushes a modal key table while
 * the component is mounted and the spec is non-null (a dialog, the fullscreen
 * viewer, the palette): it pre-empts every surface below it. `surfaceAttr`
 * marks a surface's root element so the router can find it.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { pushModal, type Binding, type ModalSpec } from "../kernel/registry/surfaces";

/**
 * Push `spec` while mounted and non-null. It is pushed again only when its id
 * or block flag changes; its BINDINGS are read live — the table of the latest
 * render answers every press, so a binding may close over the component's
 * state and props. StrictMode's double mount pushes and pops its own entry
 * (tokened), leaving the stack right; push order = mount order, so a dialog
 * opened over the fullscreen viewer is on top of it.
 */
export function useModal(spec: ModalSpec | null): void {
  const latest = useRef<Binding[]>(spec?.bindings ?? []);
  useLayoutEffect(() => {
    latest.current = spec?.bindings ?? [];
  });
  const id = spec?.id ?? null;
  const block = spec?.block ?? false;
  useEffect(() => {
    if (id === null) return;
    return pushModal({
      id,
      block,
      get bindings() {
        return latest.current;
      },
    });
  }, [id, block]);
}

/** `<div {...surfaceAttr("canvas")}>` — the root of a key surface */
export function surfaceAttr(id: string): { "data-surface": string } {
  return { "data-surface": id };
}
