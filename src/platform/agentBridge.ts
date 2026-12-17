// Phase 10: the Tauri half of the agent bridge (M6). This file is the ONLY
// place the agent plumbing touches @tauri-apps — the kernel router receives
// this transport injected (src/kernel/agent/bridge.ts may import neither
// @tauri-apps nor src/platform, per tests/kernelImports.test.ts).
//
// `agent://request` is a TAURI event, not a kernel-hub event — the hub's name
// rule (namespace.noun) refuses it, and that is on purpose: gateway traffic
// never mixes with app events. First use of @tauri-apps/api/event in the app.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { AgentRequest, AgentTransport } from "../kernel/agent/bridge";

export function createTauriAgentTransport(): AgentTransport {
  return {
    onRequest(cb) {
      // listen() resolves asynchronously — the disposed flag covers a stop()
      // that lands before the unlisten function exists (the platform.ts
      // listenForOsFileDrops shape).
      let unlisten: (() => void) | null = null;
      let disposed = false;
      void listen<AgentRequest>("agent://request", (event) => {
        // the gateway forwards the caller's Mcp-Session-Id as `session` (null without one) — passed through as is
        cb({ ...event.payload, session: typeof event.payload.session === "string" ? event.payload.session : null });
      }).then((un) => {
        if (disposed) un();
        else unlisten = un;
      });
      return () => {
        disposed = true;
        unlisten?.();
      };
    },
    respond(reqId, body) {
      // Resolves the oneshot the Rust HTTP handler is awaiting for this reqId.
      return invoke("agent_response", { reqId, result: body });
    },
  };
}

/** What Settings → Agent shows. The token travels ONLY through this invoke —
 *  never an event, never a log line, never storage (M4/M12). */
export interface AgentInfo {
  running: boolean;
  port?: number;
  token?: string;
}

export function getAgentInfo(): Promise<AgentInfo> {
  return invoke<AgentInfo>("get_agent_info");
}

/** The Settings "Check gateway" probe. Runs in RUST (a webview fetch to
 *  127.0.0.1 is cross-origin and the gateway sends no CORS headers, so the
 *  browser would always report failure even against a healthy server). */
export interface AgentSelftest {
  ok: boolean;
  detail?: string;
}

export function agentSelftest(): Promise<AgentSelftest> {
  return invoke<AgentSelftest>("agent_selftest");
}
