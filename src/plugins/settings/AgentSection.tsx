/**
 * Settings → Agent (Phase 10, M15): the MCP gateway's status, the copyable
 * per-launch bearer token, a ready-made `claude mcp add` snippet and a live
 * health check. The token is deliberately VISIBLE (unlike the masked secret
 * fields): it exists so you can paste it into an agent, and it rotates every
 * launch. It reaches this panel only through the get_agent_info invoke —
 * never an event, never a log line, never storage.
 */
import { useEffect, useState } from "react";
import { isTauri } from "../../platform/platform";
import type { AgentInfo } from "../../platform/agentBridge";

const snippetFor = (info: AgentInfo): string =>
  `claude mcp add --transport http broll-canvas http://127.0.0.1:${info.port}/mcp --header "Authorization: Bearer ${info.token}"`;

export function AgentSection() {
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [health, setHealth] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    let alive = true;
    void import("../../platform/agentBridge").then(async (m) => {
      const i = await m.getAgentInfo().catch(() => ({ running: false }) as AgentInfo);
      if (alive) setInfo(i);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!isTauri) {
    return <span className="lib-note">The agent gateway needs the desktop app — the browser build starts no local server.</span>;
  }
  if (!info) return <span className="lib-note">Reading gateway status…</span>;
  if (!info.running) {
    return (
      <span className="lib-note">
        The gateway is not running — either BCV_AGENT_DISABLE=1 was set, or no port near 8517 was free. Restart the app to try again.
      </span>
    );
  }

  const copy = (label: string, text: string) => {
    // clipboard.writeText rejects when the window is unfocused — only claim
    // success when it actually resolved, and let the note fade.
    const p = navigator.clipboard?.writeText(text);
    if (!p) {
      setCopied(null);
      return;
    }
    void p
      .then(() => {
        setCopied(label);
        window.setTimeout(() => setCopied(null), 2500);
      })
      .catch(() => setCopied(null));
  };
  const checkHealth = async () => {
    // The probe runs in Rust (agent_selftest): a webview fetch to 127.0.0.1 is
    // cross-origin with no CORS answer, so it would ALWAYS look failed here.
    const m = await import("../../platform/agentBridge");
    const r = await m.agentSelftest().catch((e) => ({ ok: false, detail: String(e) }));
    setHealth(r.ok ? `✓ the gateway answers on port ${info.port}` : `✗ ${r.detail ?? "no answer"}`);
  };

  return (
    <div>
      <div className="lib-note">
        External agents (Claude Code, any MCP client) can read this app's state and dispatch its commands over{" "}
        <b>http://127.0.0.1:{info.port}</b> — local to this computer only. Every call except /health needs the bearer token below. Actions an
        agent performs show a ⚡ badge in the Terminal's Actions chip.
      </div>
      <div className="agent-row">
        <span className="lib-note">Bearer token (rotates every launch):</span>
        <button className="panel-btn" onClick={() => copy("token", info.token ?? "")}>
          Copy token
        </button>
        <button className="panel-btn" onClick={() => void checkHealth()}>
          Check gateway
        </button>
      </div>
      <div className="agent-token">{info.token}</div>
      <div className="agent-row">
        <span className="lib-note">Connect Claude Code (run in any terminal):</span>
        <button className="panel-btn" onClick={() => copy("snippet", snippetFor(info))}>
          Copy command
        </button>
      </div>
      <div className="agent-token">{snippetFor(info)}</div>
      {copied && <div className="lib-note">Copied the {copied}.</div>}
      {health && <div className="lib-note">{health}</div>}
      <div className="lib-note">
        Security: anyone on THIS computer holding the token can act as you inside the app (including commands that read and write files), so
        treat it like a password. It is never written to logs or disk. Set BCV_AGENT_DISABLE=1 before launch to turn the gateway off, or
        BCV_AGENT_PORT to move it.
      </div>
    </div>
  );
}
