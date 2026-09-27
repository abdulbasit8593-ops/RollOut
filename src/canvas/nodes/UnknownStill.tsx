/**
 * The I20 placeholder's STILL body (the node standard, F1): the resting card
 * of a node whose plugin is not enabled says so in one element. Pure (no
 * store, no hook, no input — tests/nodeStandard.still.test.ts). The live body
 * (UnknownNode.tsx) adds the Open Settings → Plugins button.
 */
import type { BodyProps } from "../shell/types";

export const UNKNOWN_HINT = "This node's plugin is not enabled. Its data and connections are preserved.";

export function UnknownStill(_p: BodyProps) {
  return <div className="unknown-body">{UNKNOWN_HINT}</div>;
}
