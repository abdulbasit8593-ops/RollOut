/** The Terminal plugin's commands: toggle / clear / the four filters (setLevel, setTopic, setChannel, setQuery) / resetFilters / read (FP3-2: the filters and the read are what an agent uses to debug). */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { termLog, TOPICS, useTerminal, visibleEntries } from "./store";

export function registerTerminalCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "toggle",
      risk: "change",
      title: "Toggle Terminal",
      description: "Open or close the Terminal panel.",
      params: z.object({ open: z.boolean().optional().describe("force open (true) / closed (false); omit to flip") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const t = useTerminal.getState();
      if (open === undefined) t.toggle();
      else t.setOpen(open);
    },
  );

  ctx.commands.register(
    {
      name: "clear",
      risk: "change",
      title: "Clear Terminal",
      description: "Empty the Terminal log (the action log is separate).",
      params: z.object({}),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => useTerminal.getState().clear(),
  );

  ctx.commands.register(
    {
      name: "setChannel",
      risk: "change",
      title: "Terminal channel",
      description: "Show only the lines of one plugin (its id), the kernel and app lines (core), or everything (all). Lines are attributed by the pluginId the SDK stamps.",
      params: z.object({ channel: z.string().describe("all | core | <pluginId>") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ channel }) => useTerminal.getState().setChannel(channel),
  );

  ctx.commands.register(
    {
      name: "setLevel",
      risk: "change",
      title: "Terminal level",
      description: "Show only the lines of one level (debug | info | warn | error), or all.",
      params: z.object({ level: z.enum(["all", "debug", "info", "warn", "error"]).describe("all | debug | info | warn | error") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ level }) => useTerminal.getState().setFilter(level),
  );

  ctx.commands.register(
    {
      name: "setTopic",
      risk: "change",
      title: "Terminal topic",
      description: "Show only the lines about one part of the app (api = the provider service and the agent gateway; generation; commands; runs; canvas; library; documents; studio; media; storage; plugins; workers; settings; app), or all. API problems = topic api + level warn.",
      params: z.object({ topic: z.enum(["all", ...TOPICS]).describe("all or a topic") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ topic }) => useTerminal.getState().setTopic(topic),
  );

  ctx.commands.register(
    {
      name: "setQuery",
      risk: "change",
      title: "Terminal search",
      description: "Show only the lines whose text, tag, topic or correlation ids (run / node / command / canvas) contain this text; empty = no search.",
      params: z.object({ query: z.string().max(200).describe("a substring, case-insensitive; empty clears") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ query }) => useTerminal.getState().setQuery(query),
  );

  ctx.commands.register(
    {
      name: "resetFilters",
      risk: "change",
      title: "Terminal — show everything",
      description: "Clear the level, topic, channel and search filters.",
      params: z.object({}),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const t = useTerminal.getState();
      t.setFilter("all");
      t.setTopic("all");
      t.setChannel("all");
      t.setQuery("");
    },
  );

  ctx.commands.register(
    {
      name: "read",
      title: "Read the Terminal",
      description: "The last N lines that match the current filters (or the ones given) — what a person sees in the drawer, for an agent. Never includes secrets (the log never carries them).",
      params: z.object({
        limit: z.number().int().min(1).max(500).default(100).describe("how many matching lines in this answer"),
        offset: z.number().int().min(0).default(0).describe("skip the newest N matching lines (paging back: pass `next.offset`)"),
        level: z.enum(["all", "debug", "info", "warn", "error"]).optional().describe("override the drawer's level filter"),
        topic: z.enum(["all", ...TOPICS]).optional().describe("override the drawer's topic filter"),
        query: z.string().max(200).optional().describe("override the drawer's search"),
      }),
      result: z.object({ total: z.number().describe("matching lines"), returned: z.number().describe("lines in this answer"), offset: z.number(), next: z.object({ offset: z.number(), limit: z.number() }).nullable().describe("pass these to get older lines; null = nothing older"), lines: z.array(z.object({ id: z.number(), time: z.string(), level: z.string(), tag: z.string(), topic: z.string(), text: z.string(), detail: z.string().optional(), ctx: z.record(z.string(), z.string()).optional() })) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
      risk: "read", // it only looks: no action-log line (the audit trail keeps decisions, not reads)
    },
    ({ limit, offset, level, topic, query }) => {
      const s = useTerminal.getState();
      const all = visibleEntries({ entries: termLog.entries(), filter: level ?? s.filter, channel: s.channel, topic: topic ?? s.topic, query: query ?? s.query });
      const hi = Math.max(0, all.length - offset);
      const page = all.slice(Math.max(0, hi - limit), hi);
      const end = Math.min(offset, all.length) + page.length;
      return { total: all.length, returned: page.length, offset: Math.min(offset, all.length), next: end < all.length ? { offset: end, limit } : null, lines: page.map((e) => ({ id: e.id, time: e.time, level: e.level, tag: e.tag, topic: e.topic, text: e.text, ...(e.detail ? { detail: e.detail } : {}), ...(e.ctx ? { ctx: Object.fromEntries(Object.entries(e.ctx).filter(([, v]) => typeof v === "string")) as Record<string, string> } : {}) })) };
    },
  );
}
