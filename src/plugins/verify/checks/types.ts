/**
 * What a check is. A check is a pure decision over the worker's measurement:
 * `run` asks the injected `CheckIO` (the Python worker's jobs) and turns the
 * answer into a verdict body. It never stores anything and never hides a
 * failure — a throw is the RUNNER's NOT_CHECKED, never a PASS.
 */
import type { Verdict, CheckSubject } from "../../../kernel/protocol/harness";
import type { CompareImagesPayload, CompareImagesResult, ScanVideoPayload, ScanVideoResult, SeedFaultPayload, SeedFaultResult } from "../../../kernel/protocol/worker";
import type { TranscribedWord } from "../../../worker/pythonJobs";

export type CheckBody = Omit<Verdict, "id" | "planId" | "takeId" | "checkId" | "checkVersion" | "at" | "runId">;
export type JobOpts = { signal?: AbortSignal; timeoutMs?: number };

/** The worker's jobs, injected: the real one (io.ts) calls src/worker/pythonJobs, tests pass a fake. */
export interface CheckIO {
  compareImages(p: CompareImagesPayload, o?: JobOpts): Promise<CompareImagesResult>;
  scanVideo(p: ScanVideoPayload, o?: JobOpts): Promise<ScanVideoResult>;
  transcribeFile(p: { path: string }, o?: JobOpts): Promise<{ words: TranscribedWord[]; durationSec: number; language: string }>;
  seedFault(p: SeedFaultPayload, o?: JobOpts): Promise<SeedFaultResult>;
  /** where the pictures a verdict shows are written (`<appData>/verify/evidence`) */
  evidenceDir(): string;
  /** where seeded known-bad clips are written (`<appData>/verify/examples`) */
  examplesDir(): string;
}

export interface CheckDef {
  id: string;
  version: number;
  title: string;
  /** one sentence: what it applies to (check.list shows it) */
  appliesDescription: string;
  appliesTo(s: CheckSubject): boolean;
  notCovered: string[];
  /** how long one run may take before the runner answers NOT_CHECKED (default 60 s) */
  timeoutMs?: number;
  run(s: CheckSubject, io: CheckIO, signal: AbortSignal): Promise<CheckBody>;
}

/** a file name part that is safe on every disk */
export const safeName = (s: string): string => s.replace(/[^\w.-]+/g, "_");
