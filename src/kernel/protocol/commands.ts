/**
 * Commands: the ONLY door into the kernel (Phase 2 builds the bus on these).
 * A CommandSpec is what a plugin or core module registers; an Invocation is
 * one call; a Result is its outcome. Failures are values, never throws.
 *
 * `params`/`result` schemas must be JSON-Schema-representable (no
 * z.instanceof, z.custom, or un-annotated transforms): `describeCommand`
 * turns a spec into the serializable descriptor the palette, `commands.list`
 * and Phase 10's `describe_command` expose.
 */
import { z } from "zod";
import { KernelError, KernelErrorSchema, type KernelErrorLike } from "./errors";
import { EventCtxSchema, type EventCtx } from "./events";

export const COMMAND_SOURCES = ["ui", "keyboard", "agent", "plugin", "system"] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

export const UNDO_MODES = ["none", "boundary", "internal"] as const;
/** none = never snapshots · boundary = the bus snapshots before the handler · internal = the handler snapshots itself */
export type UndoMode = (typeof UNDO_MODES)[number];

export const AVAILABILITIES = ["always", "canvasOpen", "projectOpen"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

/** One rule for command names, shared with manifests. */
export const COMMAND_NAME_RE = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/;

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
  /**
   * A STRUCTURE command: it adds or removes cards or arrows on the open canvas. While the open canvas is
   * drawn from a plan (`CanvasDoc.derivedFrom`) the bus refuses it with DERIVED_CANVAS, right after the
   * availability check — the person changes the plan and the app redraws the canvas. Absent = false.
   */
  structural?: boolean;
  agentVisible: boolean;
}

export interface CommandInvocation {
  id: string;
  name: string;
  params: unknown;
  source: CommandSource;
  pluginId?: string;
  ts: number;
  /** correlation — set when a handler re-dispatches (parent command id lives in ctx.commandId) */
  ctx?: EventCtx;
}

export type CommandResult =
  | { id: string; ok: true; value?: unknown; durationMs: number }
  | { id: string; ok: false; error: KernelErrorLike; durationMs: number };

export function assertCommandName(name: string): void {
  if (!COMMAND_NAME_RE.test(name)) {
    throw new KernelError(
      "BAD_COMMAND_NAME",
      `"${name}" is not a valid command name (expected namespace.verbObject).`,
      "Use namespace.verbObject in camelCase, e.g. canvas.ingestFiles, run.cancel.",
    );
  }
}

export const CommandInvocationSchema = z.object({
  id: z.string().describe("cmd_… id"),
  name: z.string().regex(COMMAND_NAME_RE, "namespace.verbObject").describe("namespace.verbObject"),
  params: z.unknown().describe("validated later against the command's params schema"),
  source: z.enum(COMMAND_SOURCES).describe("who dispatched it"),
  pluginId: z.string().optional().describe("set when source is plugin"),
  ts: z.number().describe("Date.now() at dispatch"),
  ctx: EventCtxSchema.optional().describe("correlation ids (parent command, run, node…)"),
});

export const CommandResultSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    id: z.string().describe("the invocation id this answers"),
    ok: z.literal(true).describe("success"),
    value: z.unknown().optional().describe("the command's result, if any"),
    durationMs: z.number().nonnegative().describe("handler wall time"),
  }),
  z.strictObject({
    id: z.string().describe("the invocation id this answers"),
    ok: z.literal(false).describe("failure"),
    error: KernelErrorSchema.describe("why it failed — KernelError shape"),
    durationMs: z.number().nonnegative().describe("handler wall time"),
  }),
]);

/** The serializable projection of a CommandSpec (palette, commands.list, MCP describe_command). */
export const CommandDescriptorSchema = z.object({
  name: z.string().regex(COMMAND_NAME_RE).describe("namespace.verbObject"),
  title: z.string().describe("short human title"),
  description: z.string().describe("what it does and when to use it"),
  undo: z.enum(UNDO_MODES).describe("undo mode"),
  availableWhen: z.enum(AVAILABILITIES).optional().describe("when it may run"),
  agentVisible: z.boolean().describe("exposed to agents"),
  paramsSchema: z.record(z.string(), z.unknown()).describe("JSON Schema of params"),
  resultSchema: z.record(z.string(), z.unknown()).optional().describe("JSON Schema of the result"),
});
export type CommandDescriptor = z.infer<typeof CommandDescriptorSchema>;

export function describeCommand(spec: CommandSpec<unknown, unknown>): CommandDescriptor {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    undo: spec.undo,
    ...(spec.availableWhen ? { availableWhen: spec.availableWhen } : {}),
    agentVisible: spec.agentVisible,
    // input mode: a field with a .default() is OPTIONAL for the caller (output mode would list it as required)
    paramsSchema: z.toJSONSchema(spec.params, { io: "input" }) as Record<string, unknown>,
    ...(spec.result ? { resultSchema: z.toJSONSchema(spec.result) as Record<string, unknown> } : {}),
  };
}
