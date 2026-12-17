/** The registry of the checks (every one version 1). A playbook part names a check by its id. */
import type { CheckDef } from "./types";
import { startFrame } from "./startFrame";
import { mediaShape } from "./mediaShape";
import { noSpeech } from "./noSpeech";
import { lineWords } from "./lineWords";

export const CHECKS: readonly CheckDef[] = [startFrame, mediaShape, noSpeech, lineWords];
export const checkById = (id: string): CheckDef | undefined => CHECKS.find((c) => c.id === id);
export type { CheckDef, CheckIO, CheckBody } from "./types";
