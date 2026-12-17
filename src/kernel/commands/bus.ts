/**
 * The command bus — the only door into the app once Phase 2 lands.
 *
 *   dispatch(name, params, opts)
 *     → lookup (unknown → UNKNOWN_COMMAND naming the 3 closest names)
 *     → availableWhen guard (probes are INJECTED: the kernel never reads a store)
 *     → a `structural` command on a canvas drawn from a plan → DERIVED_CANVAS (the injected isDerivedCanvasOpen probe)
 *     → zod parse (BAD_PARAMS with the flattened issues)
 *     → risk:"spend" ⇒ the spend gate (../spend/gate.ts): price → hold an approved amount, the paid parent's cover or a
 *       person's yes at the click; NEEDS_APPROVAL otherwise — settled when the handler finishes, released when it fails
 *     → undo:"boundary" ⇒ hooks.snapshot()
 *     → handler(params, ctx)  — active-command flag set for its synchronous window
 *       (ctx.agent = the calling agent's session + role, from opts.agent; a child dispatched by the handler inherits it)
 *     → optional result parse (BAD_RESULT)
 *     → a failed paid command whose handler had started: error.charged = "unknown" (unless the thrower said)
 *     → command.completed / command.failed event on the hub (the Terminal subscribes to failures)
 *     → action log (ring 200) — except a command labelled risk:"read": a read leaves no audit line (no ring entry,
 *       so no durable-history row and no Terminal "cmd" line); a FAILED read still emits command.failed (a warning).
 *       registerCommand refuses (BAD_COMMAND) a read that declares an undo other than "none" or is structural
 *
 * Failures are VALUES (CommandResult ok:false), never throws across the bus.
 * DOM-free, store-free: runs unchanged in Node (vitest) and in the webview.
 */
import { z } from "zod";
import {
  assertCommandName,
  describeCommand,
  type CommandDescriptor,
  type CommandResult,
  type CommandSource,
  type CommandSpec,
  type UndoMode,
} from "../protocol/commands";
import { DERIVED_CANVAS_DETAIL, DERIVED_CANVAS_MESSAGE, KernelError, toKernelError } from "../protocol/errors";
import type { AgentCall } from "../protocol/agentRoles";
import type { EventCtx, EventName } from "../protocol/events";
import { ID_PREFIXES, newId } from "../protocol/ids";
import { createActionLog, summarizeParams, type ActionLog } from "./actionLog";
import { passSpendGate, spendCoverOf, withSpendCover, type ConfirmSpend, type SpendTicket } from "../spend/gate";
import { createSpendBook, type SpendBook } from "../spend/spendBook";

export type LogLevel = "debug" | "info" | "warn" | "error";

/** What app code injects. The kernel never imports a store (§4). */
export interface BusHooks {
  availability(): { canvasOpen: boolean; projectOpen: boolean };
  /** is the open canvas drawn from a plan? A `structural` command is refused there (DERIVED_CANVAS). Absent = never. */
  isDerivedCanvasOpen?(): boolean;
  snapshot(): void;
  emit(name: EventName, payload: unknown, ctx?: EventCtx): void;
  log(level: LogLevel, tag: string, text: string, detail?: string, ctx?: EventCtx): void;
  /** canvasId / projectId stamps for events and log entries */
  context(): EventCtx;
  /** the spend gate asks a person (source ui / keyboard) to approve a paid command's sum; absent = nobody can be asked */
  confirmSpend?: ConfirmSpend;
}

/** What a handler receives besides its parsed params. */
export interface CommandCtx {
  commandId: string;
  source: CommandSource;
  pluginId?: string;
  ctx: EventCtx;
  /** the agent that called (session + role) — absent for a person, a plugin or the system; children inherit it */
  agent?: AgentCall;
  /** child dispatch — the child sees THIS command's id in ctx.commandId */
  dispatch(name: string, params?: unknown): Promise<CommandResult>;
  emit(name: EventName, payload: unknown): void;
  log(level: LogLevel, text: string, detail?: string): void;
}

export type CommandHandler<P, R> = (params: P, ctx: CommandCtx) => R | Promise<R>;

export interface DispatchOptions {
  source?: CommandSource;
  pluginId?: string;
  ctx?: EventCtx;
  /** the calling agent (the agent door sets it with source "agent"); a handler's children inherit it */
  agent?: AgentCall;
}

export interface ActiveCommand {
  id: string;
  name: string;
  undo: UndoMode;
  /** snapshots taken while this command was active (its synchronous window) */
  snapshots: number;
}

export interface ListFilter {
  available?: boolean;
  agentVisible?: boolean;
  namespace?: string;
}

export interface CommandBus {
  /** Throws BAD_COMMAND_NAME / COMMAND_EXISTS / BAD_COMMAND (a read that can undo or is structural) at registration time; returns an unregister function. */
  registerCommand<P, R>(spec: CommandSpec<P, R>, handler: CommandHandler<P, R>): () => void;
  /** Never throws. */
  dispatch(name: string, params?: unknown, opts?: DispatchOptions): Promise<CommandResult>;
  listCommands(filter?: ListFilter): CommandDescriptor[];
  getSpec(name: string): CommandSpec<unknown, unknown> | undefined;
  isAvailable(name: string): boolean;
  getActiveCommand(): ActiveCommand | null;
  setHooks(partial: Partial<BusHooks>): void;
  readonly actionLog: ActionLog;
  /** the amounts a person approved this session — the spend gate draws on it (core change 3) */
  readonly spend: SpendBook;
}

const DEFAULT_HOOKS: BusHooks = {
  availability: () => ({ canvasOpen: false, projectOpen: false }),
  snapshot: () => undefined,
  emit: () => undefined,
  log: () => undefined,
  context: () => ({}),
};

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Levenshtein distance — small strings, plain DP. */
function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let left = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const cur = Math.min(prev[j] + 1, left + 1, prev[j - 1] + cost);
      prev[j - 1] = left;
      left = cur;
    }
    prev[b.length] = left;
  }
  return prev[b.length];
}

/** The n registered names closest to `name` (for UNKNOWN_COMMAND hints). */
export function closestNames(name: string, candidates: Iterable<string>, n = 3): string[] {
  return [...candidates]
    .map((c) => ({ c, d: editDistance(name.toLowerCase(), c.toLowerCase()) }))
    .sort((x, y) => x.d - y.d || x.c.localeCompare(y.c))
    .slice(0, n)
    .map((x) => x.c);
}

function compactCtx(ctx: EventCtx): EventCtx {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx)) if (typeof v === "string") out[k] = v;
  return out as EventCtx;
}

/**
 * FR-AGT-07: a paid command whose handler had started (the spend gate gave it a ticket for a price that is not 0) and then
 * failed may have charged something at the provider — "unknown", unless the thrower said itself. Every other failure charged nothing ("no" is the
 * agent door's default, so it is not written here).
 */
function chargedAfterStart(err: KernelError, ticket: SpendTicket | null): KernelError {
  if (ticket === null || ticket.quote.amount === 0 || err.charged !== undefined) return err; // a quote of 0 spends nothing
  return new KernelError(err.code, err.message, err.detail, { ...(err.next !== undefined ? { next: err.next } : {}), ...(err.meaning !== undefined ? { meaning: err.meaning } : {}), charged: "unknown" });
}

/** The command whose handler is running RIGHT NOW (synchronous window), whichever bus it came from — JS is single-threaded, so one slot is exact. */
let globalActive: ActiveCommand | null = null;

export function createCommandBus(initial?: Partial<BusHooks>, opts: { spend?: SpendBook } = {}): CommandBus {
  const hooks: BusHooks = { ...DEFAULT_HOOKS, ...initial };
  const registry = new Map<string, { spec: CommandSpec<unknown, unknown>; handler: CommandHandler<unknown, unknown> }>();
  const actionLog = createActionLog();
  const spend = opts.spend ?? createSpendBook();
  let active: ActiveCommand | null = null;

  const isAvailable = (spec: CommandSpec<unknown, unknown>): boolean => {
    const when = spec.availableWhen ?? "always";
    if (when === "always") return true;
    const a = hooks.availability();
    return when === "canvasOpen" ? a.canvasOpen : a.projectOpen;
  };

  const bus: CommandBus = {
    actionLog,
    spend,
    setHooks(partial) {
      Object.assign(hooks, partial);
    },
    registerCommand(spec, handler) {
      assertCommandName(spec.name);
      // the read label is enforced here: a read leaves no audit line, so a spec that can undo or change structure may
      // not wear it (its calls would vanish from the action log)
      if (spec.risk === "read" && (spec.undo !== "none" || spec.structural === true)) {
        const why = spec.undo !== "none" ? `declares undo "${spec.undo}"` : "is structural";
        throw new KernelError(
          "BAD_COMMAND",
          `"${spec.name}" is labelled read but ${why}: a read changes nothing.`,
          'A read only looks: register it undo "none" and not structural, or label it risk "change".',
        );
      }
      if (registry.has(spec.name)) {
        throw new KernelError(
          "COMMAND_EXISTS",
          `A command named "${spec.name}" is already registered.`,
          "Command names are global; pick another verb or namespace.",
        );
      }
      const h = handler as CommandHandler<unknown, unknown>;
      registry.set(spec.name, { spec: spec as CommandSpec<unknown, unknown>, handler: h });
      return () => {
        const cur = registry.get(spec.name);
        if (cur && cur.handler === h) registry.delete(spec.name);
      };
    },
    getSpec: (name) => registry.get(name)?.spec,
    isAvailable(name) {
      const e = registry.get(name);
      return !!e && isAvailable(e.spec);
    },
    getActiveCommand: () => active,
    listCommands(filter = {}) {
      const out: CommandDescriptor[] = [];
      for (const { spec } of registry.values()) {
        if (filter.available !== undefined && isAvailable(spec) !== filter.available) continue;
        if (filter.agentVisible !== undefined && spec.agentVisible !== filter.agentVisible) continue;
        if (filter.namespace !== undefined && spec.name.split(".")[0] !== filter.namespace) continue;
        out.push(describeCommand(spec));
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    async dispatch(name, params = {}, opts = {}) {
      const id = newId(ID_PREFIXES.command);
      const t0 = now();
      const source: CommandSource = opts.source ?? "ui";
      const entry = registry.get(name);
      const spec = entry?.spec;
      // a read leaves no audit line: the action ring (and so the durable history and the Terminal's "cmd" narration)
      // keeps the decisions — a person's trust switch, a spend approval, a gate — not the reads that poll for them
      const isRead = spec?.risk === "read";
      const elapsed = () => Math.round((now() - t0) * 100) / 100;
      // correlation ctx = what the caller passed (a re-dispatching handler passes ITS id as commandId);
      // evCtx = what this command stamps on the events it emits. Hooks are app code: a throwing hook
      // must still come back as a value (the bus never throws).
      let ctx: EventCtx = compactCtx({ ...opts.ctx });
      try {
        ctx = compactCtx({ ...hooks.context(), ...opts.ctx });
      } catch (err) {
        console.warn("[bus] context hook threw", err);
      }
      const evCtx: EventCtx = { ...ctx, commandId: id };
      const safeEmit = (evName: EventName, payload: unknown) => {
        try {
          hooks.emit(evName, payload, evCtx);
        } catch (err) {
          console.warn(`[bus] emit hook threw on ${evName}`, err);
        }
      };

      const fail = (err: KernelError): CommandResult => {
        const durationMs = elapsed();
        const error = err.toJSON();
        safeEmit("command.failed", { id, name, source, pluginId: opts.pluginId, undo: spec?.undo ?? "none", error, durationMs });
        if (!isRead) actionLog.append({ id, name, source, pluginId: opts.pluginId, ts: Date.now(), durationMs, ok: false, error, undo: spec?.undo ?? "none", params: summarizeParams(params), ctx });
        return { id, ok: false, error, durationMs };
      };

      if (!entry || !spec) {
        const near = closestNames(name, registry.keys(), 3);
        return fail(
          new KernelError(
            "UNKNOWN_COMMAND",
            `No command named "${name}".`,
            near.length ? `Did you mean: ${near.join(", ")}? (commands.list shows every agent-visible command.)` : "Nothing is registered yet.",
          ),
        );
      }
      if (!isAvailable(spec)) {
        const need = spec.availableWhen === "canvasOpen" ? "an open canvas" : "an open project";
        return fail(new KernelError("NOT_AVAILABLE", `"${name}" needs ${need}.`, "Enter a project first (project.enter), then retry."));
      }
      // core change 1 of the harness: a canvas drawn from a plan refuses structure commands — the person changes the
      // plan and the app redraws it (a throwing probe counts as "no": the canvas store's backstop still holds)
      if (spec.structural) {
        let derived = false;
        try {
          derived = hooks.isDerivedCanvasOpen?.() === true;
        } catch (err) {
          console.warn("[bus] isDerivedCanvasOpen hook threw", err);
        }
        if (derived) return fail(new KernelError("DERIVED_CANVAS", DERIVED_CANVAS_MESSAGE, DERIVED_CANVAS_DETAIL));
      }
      const parsed = spec.params.safeParse(params);
      if (!parsed.success) {
        return fail(new KernelError("BAD_PARAMS", `Bad parameters for "${name}".`, z.prettifyError(parsed.error)));
      }

      // the spend gate (core change 3): a command labelled risk "spend" runs only inside an amount a person approved —
      // priced first, then held from an approval, covered by its paid parent, or approved by a person at the click
      let spendTicket: SpendTicket | null = null;
      if (spec.risk === "spend") {
        try {
          spendTicket = await passSpendGate({
            name,
            spec,
            params: parsed.data,
            source,
            ...(opts.agent ? { agent: opts.agent } : {}),
            ctx,
            book: spend,
            parent: spendCoverOf(opts),
            confirm: hooks.confirmSpend,
            changed: (projectId) => safeEmit("spend.changed", { projectId }),
          });
        } catch (err) {
          return fail(toKernelError(err));
        }
      }

      safeEmit("command.dispatched", { id, name, source, pluginId: opts.pluginId, undo: spec.undo });
      if (spec.undo === "boundary") {
        try {
          hooks.snapshot();
        } catch (err) {
          spendTicket?.release();
          return fail(toKernelError(err));
        }
      }

      const cctx: CommandCtx = {
        commandId: id,
        source,
        pluginId: opts.pluginId,
        ctx,
        ...(opts.agent ? { agent: opts.agent } : {}),
        dispatch: (childName, childParams) => bus.dispatch(childName, childParams, withSpendCover({ source, pluginId: opts.pluginId, ctx: evCtx, ...(opts.agent ? { agent: opts.agent } : {}) }, spendTicket)),
        emit: (evName, payload) => safeEmit(evName, payload),
        log: (level, text, detail) => hooks.log(level, name, text, detail, evCtx),
      };

      let value: unknown;
      const prev = active;
      const prevGlobal = globalActive;
      const mine: ActiveCommand = { id, name, undo: spec.undo, snapshots: spec.undo === "boundary" ? 1 : 0 };
      active = mine;
      globalActive = mine;
      try {
        let pending: unknown;
        try {
          pending = entry.handler(parsed.data, cctx); // synchronous window — the guard and the snapshot count are live here
        } finally {
          active = prev;
          globalActive = prevGlobal;
        }
        value = await pending;
      } catch (err) {
        spendTicket?.release(); // a failed paid command frees what it held (NFR-SAFE-02)
        return fail(chargedAfterStart(toKernelError(err), spendTicket));
      }
      spendTicket?.settle(); // the handler finished: what it held is used
      if (spec.result) {
        const r = spec.result.safeParse(value);
        if (!r.success) {
          return fail(chargedAfterStart(new KernelError("BAD_RESULT", `"${name}" returned a value that does not match its result schema.`, z.prettifyError(r.error)), spendTicket));
        }
      }
      const durationMs = elapsed();
      safeEmit("command.completed", { id, name, source, pluginId: opts.pluginId, undo: spec.undo, durationMs });
      if (!isRead) actionLog.append({ id, name, source, pluginId: opts.pluginId, ts: Date.now(), durationMs, ok: true, undo: spec.undo, params: summarizeParams(parsed.data), snapshotted: mine.snapshots > 0, ctx });
      return value === undefined ? { id, ok: true, durationMs } : { id, ok: true, value, durationMs };
    },
  };
  return bus;
}

/** The app singleton. Tests build their own with createCommandBus(). */
export const commandBus: CommandBus = createCommandBus();
export const registerCommand: CommandBus["registerCommand"] = (spec, handler) => commandBus.registerCommand(spec, handler);
export const dispatch: CommandBus["dispatch"] = (name, params, opts) => commandBus.dispatch(name, params, opts);
export const listCommands: CommandBus["listCommands"] = (filter) => commandBus.listCommands(filter);
export const getActiveCommand: CommandBus["getActiveCommand"] = () => commandBus.getActiveCommand();

let lastWarnedId: string | null = null;
/**
 * The double-snapshot guard (I5). canvasStore.snapshot() calls this. It warns
 * when a snapshot is taken inside the SYNCHRONOUS window of a command that
 * declared undo:"boundary" (the bus already snapshotted for it). Snapshots
 * outside any command (a drag start) are silent.
 */
export function noteSnapshot(): void {
  const a = globalActive;
  if (a) a.snapshots += 1; // the action log records whether the command really took a snapshot
  if (!a || a.undo !== "boundary" || a.id === lastWarnedId) return;
  if (!import.meta.env?.DEV) return; // dev-mode warning only (spec P2.1); vitest sets DEV


  lastWarnedId = a.id;
  console.warn(
    `[bus] "${a.name}" is registered undo:"boundary" but its handler took its own snapshot — register it undo:"internal" (one user action = one snapshot, I5).`,
  );
}
