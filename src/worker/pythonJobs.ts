/**
 * The Python worker's harness jobs as plain functions (FR-LOC-03): frame
 * sheets, picture comparison, a black / frozen scan, seeded faults, and the
 * transcribe kind. Each sends one task through the worker client, parses the
 * answer with the protocol's zod schema, and throws WORKER_UNAVAILABLE when
 * no worker runs (the browser, or the worker is down). Paths are absolute
 * disk paths; bytes never travel.
 */
import { KernelError } from "../kernel/protocol/errors";
import {
  CompareImagesPayloadSchema,
  CompareImagesResultSchema,
  FrameSheetPayloadSchema,
  FrameSheetResultSchema,
  ScanVideoPayloadSchema,
  ScanVideoResultSchema,
  SeedFaultPayloadSchema,
  SeedFaultResultSchema,
  type CompareImagesPayload,
  type CompareImagesResult,
  type FrameSheetPayload,
  type FrameSheetResult,
  type ScanVideoPayload,
  type ScanVideoResult,
  type SeedFaultPayload,
  type SeedFaultResult,
} from "../kernel/protocol/worker";
import { getWorkerClient } from "./wiring";

export interface JobOpts {
  signal?: AbortSignal;
  timeoutMs?: number;
}

const LIGHT_TIMEOUT_MS = 60_000;
const SEED_TIMEOUT_MS = 300_000;
const TRANSCRIBE_TIMEOUT_MS = 4 * 3600_000;

async function run(kind: string, payload: unknown, result: { safeParse(v: unknown): { success: boolean; data?: unknown; error?: { message: string } } }, timeoutMs: number, opts?: JobOpts): Promise<unknown> {
  const client = getWorkerClient();
  if (!client) throw new KernelError("WORKER_UNAVAILABLE", "The Python worker is not running.", "Start the desktop app; the browser has no workers.");
  const raw = await client.request<unknown>(kind, payload, { timeoutMs: opts?.timeoutMs ?? timeoutMs, signal: opts?.signal });
  const parsed = result.safeParse(raw);
  if (!parsed.success) throw new KernelError("WORKER_BAD_RESULT", `The worker's ${kind} answer has the wrong shape.`, parsed.error?.message);
  return parsed.data;
}

export const frameSheet = (p: FrameSheetPayload, opts?: JobOpts) =>
  run("frameSheet", FrameSheetPayloadSchema.parse(p), FrameSheetResultSchema, LIGHT_TIMEOUT_MS, opts) as Promise<FrameSheetResult>;
export const compareImages = (p: CompareImagesPayload, opts?: JobOpts) =>
  run("compareImages", CompareImagesPayloadSchema.parse(p), CompareImagesResultSchema, LIGHT_TIMEOUT_MS, opts) as Promise<CompareImagesResult>;
export const scanVideo = (p: ScanVideoPayload, opts?: JobOpts) =>
  run("scanVideo", ScanVideoPayloadSchema.parse(p), ScanVideoResultSchema, LIGHT_TIMEOUT_MS, opts) as Promise<ScanVideoResult>;
export const seedFault = (p: SeedFaultPayload, opts?: JobOpts) =>
  run("seedFault", SeedFaultPayloadSchema.parse(p), SeedFaultResultSchema, SEED_TIMEOUT_MS, opts) as Promise<SeedFaultResult>;

export interface TranscribedWord {
  text: string;
  start: number;
  end: number;
  prob?: number;
}
const TranscribeAnswer = {
  safeParse(v: unknown) {
    const o = v as { words?: unknown; durationSec?: unknown; language?: unknown } | null;
    if (!o || !Array.isArray(o.words) || typeof o.durationSec !== "number" || typeof o.language !== "string") {
      return { success: false as const, error: { message: "expected { words[], durationSec, language }" } };
    }
    return { success: true as const, data: { words: o.words as TranscribedWord[], durationSec: o.durationSec, language: o.language } };
  }
};
/** Wraps the existing `transcribe` kind: the words with their times. */
export function transcribeFile(p: { path: string; model?: string; language?: string }, opts?: JobOpts): Promise<{ words: TranscribedWord[]; durationSec: number; language: string }> {
  return run("transcribe", p, TranscribeAnswer, TRANSCRIBE_TIMEOUT_MS, opts) as Promise<{ words: TranscribedWord[]; durationSec: number; language: string }>;
}

