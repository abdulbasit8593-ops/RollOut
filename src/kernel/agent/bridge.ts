// Phase 10: the kernel half of the agent bridge — a pure router. The Rust
// gateway forwards every HTTP call as `{reqId, method, params}`; this module
// finds the matching tool, runs it, and answers over the injected transport.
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
// - a hung tool is cut off after 25s, safely under the Rust 30s backstop (M9).

/** One forwarded call from the Rust gateway. */
export interface AgentRequest {
  reqId: string;
  method: string;
  params: unknown;
}

/** What goes back to Rust. Plain data — Rust wraps it into the MCP envelope. */
export type AgentResponseBody =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; message: string; detail?: string } };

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
  run(params: unknown): Promise<unknown> | unknown;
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
}

const DEFAULT_TOOL_TIMEOUT_MS = 25_000;

/** A thrown value that already looks like a KernelError keeps its own code. */
function toError(e: unknown): { code: string; message: string; detail?: string } {
  if (e && typeof e === "object" && "code" in e && typeof (e as { code: unknown }).code === "string") {
    const k = e as { code: string; message?: unknown; detail?: unknown };
    return {
      code: k.code,
      message: typeof k.message === "string" ? k.message : k.code,
      ...(typeof k.detail === "string" ? { detail: k.detail } : {}),
    };
  }
  const message = e instanceof Error ? e.message : String(e);
  return { code: "TOOL_ERROR", message };
}

export function createAgentBridge(opts: AgentBridgeOptions): { stop(): void } {
  const timeoutMs = opts.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  let stopped = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const handle = (msg: AgentRequest): void => {
    if (stopped) return; // a request slipping in after stop() (late listener) is dropped
    const started = Date.now();
    let responded = false;
    const respond = (body: AgentResponseBody): void => {
      if (responded || stopped) return;
      responded = true;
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
      respond({
        ok: false,
        error: { code: "METHOD_NOT_FOUND", message: `unknown tool "${msg.method}"` },
      });
      return;
    }
    if (tool.guarded && !opts.projectOpen()) {
      respond({
        ok: false,
        error: {
          code: "NO_PROJECT",
          message: "Open a project in the app first.",
          detail: "Call get_state to see status; dispatch project.list, then project.enter (or project.create) to open a project — those run with no project open.",
        },
      });
      return;
    }

    const timer = setTimeout(() => {
      timers.delete(timer);
      respond({
        ok: false,
        error: {
          code: "TIMEOUT",
          message: `the "${msg.method}" tool did not finish within ${timeoutMs}ms`,
        },
      });
    }, timeoutMs);
    timers.add(timer);
    void (async () => {
      try {
        const value = await tool.run(msg.params);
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
