/**
 * The node shell's body contract (the node standard, S3 part 2): what a node
 * type's STILL and LIVE bodies receive. The shell owns the box, the ring,
 * the header, the ports, the badges, the status pill and the media layer;
 * a body draws only what is its own, laid out from the numbers it is handed
 * (`box`, `body`), never from a CSS width.
 *
 * - A STILL body is pure: no hook except useMemo, no store import, no effect,
 *   no `<video>` / `<textarea>` / `<select>` (tests/nodeStandard.still.test.ts).
 *   It lives in a still-only file (`*Still.tsx` or stillBodies.tsx).
 * - A LIVE body may subscribe, run effects and mount inputs; it gets the
 *   popover door, the editing flag and what made the card live.
 * Both register by NAME (`ui.component` = live, `ui.still` = still) through
 * the host component registry — `ctx.nodeTypes.register(manifest, { Name: C })`.
 */
import type { ReactNode } from "react";
import type { NodeTypeManifest } from "../../kernel/protocol/manifests";
import type { Box, Rect } from "../../kernel/registry/nodeGeometry";
import type { NodeRunView } from "../../kernel/runs/nodeView";
import type { NodeFacts } from "../../state/canvasIndex";
import type { LiveCause } from "./nodeLive";

/** the component names a placeholder card's bodies register under (a node whose type is not registered, I20; src/canvas/nodes/UnknownStill.tsx / UnknownNode.tsx) */
export const PLACEHOLDER_STILL = "UnknownStill";
export const PLACEHOLDER_LIVE = "UnknownLive";

export interface BodyProps<D = Record<string, unknown>> {
  id: string;
  type: string;
  data: Readonly<D>;
  /** the node type's manifest; undefined for a placeholder (a type whose plugin is not enabled, I20) */
  manifest: NodeTypeManifest | undefined;
  /** the whole card, canvas px */
  box: Box;
  /** the picture / content rect inside the box (below a bar header, between chrome rows) */
  body: Rect;
  facts: NodeFacts;
  status: NodeRunView;
  selected: boolean;
}

export interface NodePopoverApi {
  /** open a popover under `anchor` (a portal into .canvas-stage-main); it closes on a gesture or an outside press */
  open(anchor: HTMLElement, render: (close: () => void) => ReactNode): void;
  close(): void;
  readonly isOpen: boolean;
}

export interface LiveBodyProps<D = Record<string, unknown>> extends BodyProps<D> {
  popover: NodePopoverApi;
  /** keeps the card live while a field has focus */
  setEditing(on: boolean): void;
  /** what made the card live (a click on the still prompt focuses the live field) */
  enteredBy: LiveCause | null;
}
