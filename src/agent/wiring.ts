// Phase 10: boots the agent bridge (M6). The app layer is the meeting point —
// it hands the Tauri transport (src/platform) and the real kernel/stores into
// the pure kernel router. In the browser demo this is a no-op: nothing
// listens, and Settings → Agent says desktop-only.
import { createAgentBridge } from "../kernel/agent/bridge";
import { createNoticeBoard, NOTICE_EVENTS } from "../kernel/agent/notices";
import { commandBus } from "../kernel/commands/bus";
import { eventHub } from "../kernel/events/hub";
import type { EventName } from "../kernel/protocol/events";
import type { DocEntry } from "../kernel/docs/docsIndex";
import { searchDocs } from "../kernel/docs/docsIndex";
import { describeNodeTypes } from "../kernel/registry/nodeTypes";
import { kernel } from "../commands/kernelWiring";
import { getDocsHub } from "../plugins/docs-hub/store";
import { channelOf, term, termLog } from "../plugins/terminal/store";
import { useProjects } from "../projects/projectsStore";
import { isTauri } from "../platform/platform";

import type { AgentActionEntry, AgentToolDeps } from "./tools";
import { buildAgentTools } from "./tools";

let started = false;

export async function startAgentBridge(): Promise<void> {
  if (!isTauri || started) return;
  started = true;
  const { createTauriAgentTransport } = await import("../platform/agentBridge");

  // FR-AGT-09: the notices an agent waits for, made from the hub's events; a session sees its open project's and the shared ones
  const notices = createNoticeBoard({ projectId: () => useProjects.getState().activeId });
  for (const name of NOTICE_EVENTS) eventHub.on(name as EventName, (e) => void notices.push(e.name, e.payload, e.ctx));

  const deps: AgentToolDeps = {
    getSnapshot: () => kernel.getSnapshot(),
    getRuns: () => kernel.getRuns(),
    // the durable record (2,000 per project) — imported lazily so a Node test never opens IDB
    runHistory: async () => (await import("../state/historyWiring")).history.tailRuns(useProjects.getState().activeId, 2000),
    // The only mutation door — source "agent" is what the ⚡ badge keys off.
    dispatch: (name, params, opts) => kernel.dispatch(name, params, opts),
    listCommands: () => commandBus.listCommands(), // unfiltered: the tools tell "unknown" from "forbidden"
    projectOpen: () => useProjects.getState().activeId !== null,
    openProject: () => {
      const st = useProjects.getState();
      const p = st.activeId ? st.projects[st.activeId] : undefined;
      return p ? { id: p.id, name: p.name } : null;
    },
    notices,
    actionLog: () => commandBus.actionLog.entries(),
    actionHistory: async () => (await (await import("../state/historyWiring")).history.tailActions(useProjects.getState().activeId, 2000)) as AgentActionEntry[],
    terminal: () =>
      termLog.entries().map((e) => ({
        time: e.time,
        level: e.level,
        tag: e.tag,
        text: e.text,
        ...(e.detail ? { detail: e.detail } : {}),
        pluginId: channelOf(e),
        id: e.id,
      })),
    docs: () => {
      const st = getDocsHub();
      return { groups: st.groups, entries: st.entries };
    },
    // The entries the tool hands back came from getDocsHub() above, so the
    // narrow AgentDocEntry view widens back to the real DocEntry safely.
    searchDocs: (entries, query, limit) => searchDocs(entries as DocEntry[], query, limit),
    describeNodeTypes: (query) => describeNodeTypes(query ?? null),
  };

  createAgentBridge({
    transport: createTauriAgentTransport(),
    tools: buildAgentTools(deps),
    projectOpen: () => useProjects.getState().activeId !== null,
    notices,
    // M14: name, outcome and duration only — never params, never the token.
    // The method string comes from the wire (any /rpc caller): collapse
    // whitespace and cap it so nobody forges terminal lines or floods the ring.
    log: (e) => {
      const method = e.method.replace(/\s+/g, " ").slice(0, 80);
      const line = `${method} ${e.ok ? "ok" : `failed (${e.code ?? "?"})`} in ${e.durationMs}ms`;
      if (e.ok) term.info("agent", line);
      else term.warn("agent", line);
    },
  });
}
