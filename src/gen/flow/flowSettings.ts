/**
 * COMPAT SHIM (FP1-1, task 4): the FlowPilot settings moved INTO the
 * `google-flow-nodes` plugin (settings namespace changed from `kernel.flow*`
 * to the plugin's own — activation carries stored values over once,
 * copy-if-absent). Remaining imports through this path are I15 leaks the
 * task-7 sweep repoints; the shim dies with the sweep.
 */
export { GF_KEYS as FLOW_KEYS, GF_SETTINGS as FLOW_SETTINGS, SPEND_WORD, applyFlowSettings, watchFlowSettings } from "../../plugins/google-flow-nodes/settings";
