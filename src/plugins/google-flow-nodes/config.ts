/**
 * Runtime configuration for the FlowPilot client (docs.html: a FastAPI +
 * Playwright service on localhost that drives Google Flow through a real
 * logged-in Chrome — REST on http://127.0.0.1:8001, no auth, {success,error}
 * envelope).
 *
 * HARD RULE (test discipline): while `testMode` is on — and it is ON BY
 * DEFAULT — every request that reaches FlowPilot is forced to the cheapest
 * tier for its mode, regardless of what the node's picker says:
 *
 *   video → "Veo 3.1 - Lite [Lower Priority]"   (free per docs.html)
 *   image → "Nano Banana 2"                      (cheapest listed image model;
 *            the spec's model strings are mode-scoped, so the free Veo tier
 *            is NOT valid for mode:"image" — the validator would refuse it)
 *
 * The card still displays the user's chosen model; only the wire request is
 * overridden. Flip `testMode: false` deliberately, once real production runs
 * are intended.
 */
import type { JobPriority } from "../gen-kit/transport";

export interface FlowConfig {
  /** FlowPilot service root — REST + WS live on the same port */
  baseUrl: string;
  /** optional: pin generations to one Flow project; blank = the open project */
  projectId: string;
  /** forces the cheap test models on every request */
  testMode: boolean;
  /** local queue width: how many jobs run concurrently (FlowPilot itself
   *  serializes browser work and allows max 6 generations in flight) */
  concurrency: number;
  /** poll cadence + give-up deadline for /api/generation-job */
  pollIntervalMs: number;
  pollTimeoutMs: number;
}

export const TEST_VIDEO_MODEL = "Veo 3.1 - Lite [Lower Priority]";
export const TEST_IMAGE_MODEL = "Nano Banana 2";
export const TEST_PRIORITY: JobPriority = "low";

const config: FlowConfig = {
  baseUrl: "http://127.0.0.1:8001",
  projectId: "",
  testMode: true,
  concurrency: 2,
  pollIntervalMs: 2500,
  pollTimeoutMs: 10 * 60_000,
};

export function getFlowConfig(): Readonly<FlowConfig> {
  return config;
}

export function setFlowConfig(patch: Partial<FlowConfig>): void {
  Object.assign(config, patch);
}

/** The exact model string that goes on the wire for this mode. */
export function effectiveModel(requested: string, mode: "image" | "video"): string {
  if (!config.testMode) return requested;
  return mode === "video" ? TEST_VIDEO_MODEL : TEST_IMAGE_MODEL;
}

/** The local queue lane actually used. */
export function effectivePriority(requested: JobPriority): JobPriority {
  return config.testMode ? TEST_PRIORITY : requested;
}

