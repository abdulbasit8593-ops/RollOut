/**
 * Agent roles (FR-CHK-09, FR-AGT-08): who is calling through the agent door. Pure — no stores, no Tauri.
 *
 * A SESSION is one MCP connection: the gateway gives each `initialize` a fresh id (the `Mcp-Session-Id` header) and
 * forwards it on every call. A session may take a ROLE once (the `briefing` tool's `role` param); the role limits what
 * it may dispatch:
 *   planner  plans: reads and changes, never generates (no spend, no outward)
 *   maker    makes takes: reads, changes and paid generation, but never writes the plan's lessons or edits the plan
 *   checker  only reads, plus answering a look (`check.answerLook`) — it cannot generate, edit the plan or approve
 * A session with no role is unrestricted (agentVisible and the person-only rules still apply to every agent).
 *
 * The honest limit: a role stops an honest agent's mistakes. Every agent enters with the same bearer token, so a
 * program that wants to cheat can open a new connection and take another role.
 */
import type { CommandRisk } from "./commands";

export const AGENT_ROLES = ["planner", "maker", "checker"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/** The caller of a command, when it is an agent: its session (null = a call without a session id) and its role. */
export interface AgentCall {
  session: string | null;
  role: AgentRole | null;
}

/** What a role may dispatch: the risks it may run, the commands it may run whatever their risk, the commands it never runs. */
export const ROLE_LIMITS: Record<AgentRole, { risks: readonly CommandRisk[]; also: readonly string[]; never: readonly string[] }> = {
  planner: { risks: ["read", "change"], also: [], never: ["plan.generate", "plan.repair", "plan.redoSame"] },
  maker: { risks: ["read", "change", "spend"], also: [], never: ["knowledge.propose", "knowledge.proposeFrom", "plan.patch", "plan.propose"] },
  checker: { risks: ["read"], also: ["check.answerLook"], never: [] },
};

export function isAgentRole(x: unknown): x is AgentRole {
  return typeof x === "string" && (AGENT_ROLES as readonly string[]).includes(x);
}

/** May a session of this role dispatch the command `name` of this risk? A null role (no role taken) may. */
export function roleAllows(role: AgentRole | null, name: string, risk: CommandRisk): boolean {
  if (role === null) return true;
  const limits = ROLE_LIMITS[role];
  if (limits.never.includes(name)) return false;
  if (limits.also.includes(name)) return true;
  return limits.risks.includes(risk);
}
