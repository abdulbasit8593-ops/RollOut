// Phase 10: the kernel half of the agent bridge — a pure router. The Rust
// gateway forwards every HTTP call as `{reqId, method, params, session}`; this
// module finds the matching tool, runs it, and answers over the injected transport.
//
// Why injected? The kernel folder rule (tests/kernelImports.test.ts) forbids
// this file from importing @tauri-apps or src/platform. The Tauri transport
// (`src/platform/agentBridge.ts`) is handed IN by the app wiring, mirroring how
// `createTauriSecretStore(invoke)` gets its invoke function (M6).
//
// Guarantees the tests pin down:
// - every request gets EXACTLY ONE response (success, error, guard or timeout),
//   so the Rust oneshot on the other end always resolves;
// - guarded tools answer `NO_PROJECT` when no project is open (spec P10.2 —
//   this code does not exist elsewhere; the command bus says NOT_AVAILABLE);
// - a hung tool is cut off after 25s, safely under the Rust 30s backstop (M9);
// - every error has ONE shape (FR-AGT-07): what happened, what it means, what to
//   do next and whether anything was charged (errorGuide.ts fills what the thrower
//   did not say);
// - every answer says how many notices are new for the caller's session (FR-AGT-09);
// - a SESSION (one MCP connection: the gateway's Mcp-Session-Id) takes a ROLE once
//   (FR-CHK-09); the tools read it from the call and the dispatch tool checks it.
import { isAgentRole, type AgentCall, type AgentRole } from "../protocol/agentRoles";
import type { Charged } from "../protocol/errors";
import { toAgentError, type AgentErrorBody } from "./errorGuide";
import type { NoticeBoard } from "./notices";

export type { AgentErrorBody } from "./errorGuide";

/** One forwarded call from the Rust gateway. */
export interface AgentRequest {
  reqId: string;
  method: string;
  params: unknown;
  /** the caller's MCP session (the Mcp-Session-Id header); null or absent = a call without one */
  session?: string | null;
}

/** What goes back to Rust. Plain data — Rust wraps it into the MCP envelope. */
export type AgentResponseBody =
  | { ok: true; value: unknown; notices?: number }
  | { ok: false; error: AgentErrorBody; notices?: number };

/** What a tool knows about its caller: the session, its role, and the one way to take a role. */
export interface AgentToolCall extends AgentCall {
  /** Take a role for this session — once. A different role later = FORBIDDEN; no session = BAD_PARAMS. */
  takeRole(role: AgentRole): void;
}

/** A call with no session and no role (a tool run outside the bridge, e.g. in a test). */
export const NO_AGENT_CALL: AgentToolCall = {
  session: null,
  role: null,
  takeRole() {
    throw Object.assign(new Error("Roles need a session: connect through the MCP endpoint (its initialize gives the Mcp-Session-Id)."), {
      code: "BAD_PARAMS",
      next: "Send initialize on /mcp, then pass the Mcp-Session-Id header on every call and ask briefing { role } again.",
    });
  },
};

export interface AgentTransport {
  /** Subscribe to forwarded requests; returns an unsubscribe function. */
  onRequest(cb: (msg: AgentRequest) => void): () => void;
  /** Deliver one answer (the `agent_response` invoke on the Tauri side). */
  respond(reqId: string, body: AgentResponseBody): Promise<void> | void;
}

export interface AgentTool {
  name: string;
  description: string;
  /** Plain JSON Schema for the tool's params (hand-written, MCP `inputSchema`). */
  inputSchema: Record<string, unknown>;
  /** false only for the status tool (get_state); everything else needs a project. */
  guarded: boolean;
  /** true for a tool that can run a paid command (dispatch): its TIMEOUT says charged "unknown" */
  mayCharge?: boolean;
  run(params: unknown, call?: AgentToolCall): Promise<unknown> | unknown;
}

export interface AgentBridgeOptions {
  transport: AgentTransport;
  tools: AgentTool[];
  /** Availability probe, injected like the bus hooks (no store imports here). */
  projectOpen(): boolean;
  /** Default 25 000 — under the Rust gateway's 30s oneshot timeout. */
  toolTimeoutMs?: number;
  /** Observability hook (the wiring logs to the terminal — never params or tokens). */
  log?(entry: { method: string; ok: boolean; durationMs: number; code?: string }): void;
  /** The notices board (FR-AGT-09): every answer carries how many are new for the session. Absent = no count. */
  notices?: NoticeBoard;
}

const DEFAULT_TOOL_TIMEOUT_MS = 25_000;
/** how many sessions keep their role (the oldest is forgotten first) */
const MAX_SESSIONS = 1000;

/** A thrown value that already looks like a KernelError keeps its own code (and its meaning / next / charged). */
function toError(e: unknown): AgentErrorBody {
  if (e && typeof e === "object" && "code" in e && typeof (e as { code: unknown }).code === "string") {
    const k = e as { code: string; message?: unknown; detail?: unknown; meaning?: unknown; next?: unknown; charged?: unknown };
    return toAgentError({
      code: k.code,
      message: typeof k.message === "string" ? k.message : k.code,
      ...(typeof k.detail === "string" ? { detail: k.detail } : {}),
      meaning: k.meaning,
      next: k.next,
      charged: k.charged,
    });
  }
  const message = e instanceof Error ? e.message : String(e);
  return toAgentError({ code: "TOOL_ERROR", message });
}

const fail = (code: string, message: string, extra: { detail?: string; next?: string; charged?: Charged } = {}): AgentResponseBody => ({
  ok: false,
  error: toAgentError({ code, message, ...extra }),
});

export function createAgentBridge(opts: AgentBridgeOptions): { stop(): void } {
  const timeoutMs = opts.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  let stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  /** session id → the role it took (null = none yet) */
  const roles = new Map<string, AgentRole | null>();

  const callOf = (session: string | null): AgentToolCall => {
    if (session !== null && !roles.has(session)) {
      roles.set(session, null);
      if (roles.size > MAX_SESSIONS) roles.delete(roles.keys().next().value as string);
    }
    const role = session === null ? null : (roles.get(session) ?? null);
    if (session === null) return NO_AGENT_CALL;
    return {
      session,
      role,
      takeRole(next) {
        if (!isAgentRole(next)) throw Object.assign(new Error(`"${String(next)}" is not a role.`), { code: "BAD_PARAMS", next: "Ask briefing { role } with planner, maker or checker." });
        const had = roles.get(session) ?? null;
        if (had !== null && had !== next) {
          throw Object.assign(new Error(`This connection is the ${had}; open a new connection for another role.`), {
            code: "FORBIDDEN",
            meaning: "A connection takes its role once and keeps it.",
            next: `Open a new MCP connection (initialize) and ask briefing { role: "${next}" } there.`,
          });
        }
        roles.set(session, next);
        this.role = next;
      },
    };
  };

  const handle = (msg: AgentRequest): void => {
    if (stopped) return; // a request slipping in after stop() (late listener) is dropped
    const started = Date.now();
    const session = typeof msg.session === "string" && msg.session !== "" ? msg.session : null;
    try {
      opts.notices?.touch(session);
    } catch {
      /* a failing board never blocks a call */
    }
    let responded = false;
    const respond = (raw: AgentResponseBody): void => {
      if (responded || stopped) return;
      responded = true;
      let notices: number | undefined;
      try {
        notices = opts.notices?.countNew(session);
      } catch {
        notices = undefined;
      }
      const body: AgentResponseBody = notices === undefined ? raw : { ...raw, notices };
      // respond may return a PROMISE (the Tauri invoke) — a rejection must not
      // become an unhandled rejection; the Rust 30s timeout covers the caller.
      void Promise.resolve()
        .then(() => opts.transport.respond(msg.reqId, body))
        .catch(() => {
          /* the transport is gone (window closing) — nothing left to tell */
        });
      try {
        opts.log?.({
          method: msg.method,
          ok: body.ok,
          durationMs: Date.now() - started,
          ...(body.ok ? {} : { code: body.error.code }),
        });
      } catch {
        /* a throwing log hook must never break the event listener */
      }
    };

    // tools/list is the MCP protocol layer, not a tool — never guarded, so
    // clients can always enumerate what exists before opening a project.
    if (msg.method === "tools/list") {
      respond({
        ok: true,
        value: {
          tools: opts.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
        },
      });
      return;
    }

    const tool = byName.get(msg.method);
    if (!tool) {
      respond(fail("METHOD_NOT_FOUND", `unknown tool "${msg.method}"`));
      return;
    }
    if (tool.guarded && !opts.projectOpen()) {
      respond(
        fail("NO_PROJECT", "Open a project in the app first.", {
          detail: "Call get_state to see status; dispatch project.list, then project.enter (or project.create) to open a project — those run with no project open.",
        }),
      );
      return;
    }

    const timer = setTimeout(() => {
      timers.delete(timer);
      // a tool that can run a paid command may still be running it: whether anything was charged is not known
      respond(fail("TIMEOUT", `the "${msg.method}" tool did not finish within ${timeoutMs}ms`, { charged: tool.mayCharge ? "unknown" : "no" }));
    }, timeoutMs);
    timers.add(timer);
    const call = callOf(session);
    void (async () => {
      try {
        const value = await tool.run(msg.params, call);
        respond({ ok: true, value });
      } catch (e) {
        respond({ ok: false, error: toError(e) });
      } finally {
        clearTimeout(timer);
        timers.delete(timer);
      }
    })();
  };

  const unsubscribe = opts.transport.onRequest(handle);
  return {
    stop() {
      stopped = true; // in-flight tools finish silently: respond() short-circuits
      unsubscribe();
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
