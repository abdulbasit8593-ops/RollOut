/**
 * A module-level handle to the React Flow instance so non-component code
 * (controller, keymap) can call fitView / setViewport / screenToFlowPosition.
 * Set once by FlowCanvas on init.
 */
import type { ReactFlowInstance } from "@xyflow/react";

let instance: ReactFlowInstance | null = null;

export function setRf(rf: ReactFlowInstance): void {
  instance = rf;
}
export function getRf(): ReactFlowInstance | null {
  return instance;
}
/** FlowCanvas unmounts at the project gate: a stale instance must not answer (C3). */
export function clearRf(): void {
  instance = null;
}
