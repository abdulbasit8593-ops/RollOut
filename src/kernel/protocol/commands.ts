/**
 * Commands: the ONLY door into the kernel (Phase 2 builds the bus on these).
 * A CommandSpec is what a plugin or core module registers; an Invocation is
 * one call; a Result is its outcome. Failures are values, never throws.
 */
import { z } from "zod";
import { KernelError } from "./errors";

export const COMMAND_SOURCES = ["ui", "keyboard", "agent", "plugin", "system"] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

/** none = never snapshots · boundary = the bus snapshots before the handler · internal = the handler snapshots itself */
export type UndoMode = "none" | "boundary" | "internal";
export type Availability = "always" | "canvasOpen" | "projectOpen";

export interface CommandSpec<P = unknown, R = unknown> {
  /** namespace.verbObject, e.g. "canvas.ingestFiles" */
  name: string;
  /** short human title (command palette) */
  title: string;
  /** agent-facing description — say what it does and when to use it */
  description: string;
  params: z.ZodType<P>;
  result?: z.ZodType<R>;
  undo: UndoMode;
  availableWhen?: Availability;
  agentVisible: boolean;
}

export interface CommandInvocation {
  id: string;
  name: string;
  params: unknown;
  source: CommandSource;
  pluginId?: string;
  ts: number;
}

export interface CommandResult {
  id: string;
  ok: boolean;
  value?: unknown;
  error?: { code: string; message: string; detail?: string };
  durationMs: number;
}

const NAME_RE = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

export function assertCommandName(name: string): void {
  if (!NAME_RE.test(name)) {
    throw new KernelError(
      "BAD_COMMAND_NAME",
      `"${name}" is not a valid command name (expected namespace.verbObject).`,
      "Use namespace.verbObject in camelCase, e.g. canvas.ingestFiles, run.cancel.",
    );
  }
}

export const CommandInvocationSchema = z.object({
  id: z.string().describe("cmd_… id"),
  name: z.string().regex(NAME_RE, "namespace.verbObject").describe("namespace.verbObject"),
  params: z.unknown().describe("validated later against the command's params schema"),
  source: z.enum(COMMAND_SOURCES).describe("who dispatched it"),
  pluginId: z.string().optional().describe("set when source is plugin"),
  ts: z.number().describe("Date.now() at dispatch"),
});

export const CommandResultSchema = z.object({
  id: z.string().describe("the invocation id this answers"),
  ok: z.boolean().describe("true = value is set; false = error is set"),
  value: z.unknown().optional().describe("the command's result, if any"),
  error: z
    .object({
      code: z.string().describe("KernelError code"),
      message: z.string().describe("short, card/agent-safe"),
      detail: z.string().optional().describe("what to do next"),
    })
    .optional(),
  durationMs: z.number().nonnegative().describe("handler wall time"),
});
