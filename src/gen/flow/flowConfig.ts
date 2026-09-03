/**
 * COMPAT SHIM (FP1-1, task 4): the FlowPilot runtime config moved into the
 * `google-flow-nodes` plugin (`src/plugins/google-flow-nodes/config.ts`).
 * Every remaining import through this path is an I15 leak the task-7 sweep
 * repoints (kit files may not touch provider config at all); the shim dies
 * with the sweep.
 */
export {
  TEST_IMAGE_MODEL,
  TEST_PRIORITY,
  TEST_VIDEO_MODEL,
  effectiveModel,
  effectivePriority,
  getFlowConfig,
  setFlowConfig,
  type FlowConfig,
} from "../../plugins/google-flow-nodes/config";
