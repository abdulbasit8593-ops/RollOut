/**
 * COMPAT SHIM (FP1-1, 3b): the mechanism-agnostic transport machinery moved to
 * `src/plugins/gen-kit/transport.ts` under provider-neutral names — this file
 * re-exports it under the historical `Flow*` names so the Google client (and
 * any straggler) keeps compiling until task 4 moves `src/gen/flow/` into the
 * `google-flow-nodes` plugin, at which point this shim goes with it. Same
 * classes and functions — `instanceof` works across both names.
 */
export {
  GenApiError as FlowApiError,
  cancelledError,
  errorParts,
  isCancellation,
} from "../../plugins/gen-kit/transport";
export type {
  GenErrorCode as FlowErrorCode,
  GenImageRequest as FlowImageRequest,
  GenImageResult as FlowImageResult,
  GenTransport as FlowTransport,
  GenVideoRequest as FlowVideoRequest,
  GenVideoResult as FlowVideoResult,
  JobPhase,
  JobPriority,
  TransportCtx,
} from "../../plugins/gen-kit/transport";
