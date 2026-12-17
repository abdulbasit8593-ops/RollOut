/**
 * debug.* — the developer's instruments (2026-09-18): the HUD across the
 * top-left corner (frame rate, frame times, long tasks, store / event rates,
 * memory, element counts, the slowest named things) and a snapshot of the
 * same numbers for an agent.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { reg } from "../define";
import { useApp } from "../../state/appStore";
import { BUILD, COUNTERS, perf } from "../../debug/perf";

export function registerDebugCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "debug.toggleHud",
      risk: "change",
      title: "Debug HUD",
      description: "Show or hide the debug overlay in the top-left corner (F8): fps with a frame-time graph, average and worst frame time, slow frames, busy (main-thread lateness), long tasks, the DEV / PROD build badge, store updates and hub events per second, autosaves, JS heap, DOM and media element counts, the declared counters per second, zoom, node / edge counts, pending ingest, waveforms made / read from their stored records, whether a drag is in flight, and the slowest named things of the last ten seconds.",
      params: z.object({ open: z.boolean().optional().describe("force on (true) / off (false); omit to flip") }),
      result: z.object({ open: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ open }) => {
      const app = useApp.getState();
      const next = open ?? !app.debugHud;
      app.setDebugHud(next);
      return { open: next };
    },
  );

  reg(
    bus,
    {
      name: "debug.perf",
      risk: "read",
      title: "Performance snapshot",
      description: "The last second of the debug sampler as numbers (fps, avgMs, maxMs, slow frames, busyMs, long tasks, store updates, hub events, saves, heap MB, DOM and media element counts, every declared counter per second) plus the slowest named things of the last ten seconds, the running totals of the declared counters since the page loaded and the build (dev / prod). Per-second values are zeros until the HUD has been on for a second; the totals always count.",
      params: z.object({}),
      result: z.object({ fps: z.number(), avgMs: z.number(), maxMs: z.number(), slow: z.number(), busyMs: z.number(), longTasks: z.number(), longestTaskMs: z.number(), storeUpdates: z.number(), hubEvents: z.number(), saves: z.number(), heapMb: z.number(), domNodes: z.number(), mediaElements: z.number(), slowest: z.array(z.object({ label: z.string(), ms: z.number(), count: z.number() })), counters: z.record(z.string(), z.number()), totals: z.record(z.string(), z.number()), build: z.enum(["dev", "prod"]), running: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const s = perf.snapshot;
      return { fps: s.fps, avgMs: Math.round(s.avgMs * 10) / 10, maxMs: Math.round(s.maxMs * 10) / 10, slow: s.slow, busyMs: Math.round(s.busyMs * 10) / 10, longTasks: s.longTasks, longestTaskMs: Math.round(s.longestTaskMs), storeUpdates: s.storeUpdates, hubEvents: s.hubEvents, saves: s.saves, heapMb: Math.round(s.heapMb), domNodes: s.domNodes, mediaElements: s.mediaElements, slowest: perf.slowest().map((x) => ({ label: x.label, ms: Math.round(x.ms), count: x.count })), counters: Object.fromEntries(COUNTERS.map((c) => [c, s.counters[c]])), totals: perf.totals(), build: BUILD, running: perf.running };
    },
  );
}
