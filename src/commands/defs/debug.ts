/**
 * debug.* — the developer's instruments (2026-09-18): the HUD across the
 * top of the app (frame rate, frame times, long tasks, store / event rates,
 * memory, element counts) and a snapshot of the same numbers for an agent.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { reg } from "../define";
import { useApp } from "../../state/appStore";
import { perf } from "../../debug/perf";

export function registerDebugCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "debug.toggleHud",
      title: "Debug HUD",
      description: "Show or hide the debug strip across the top of the app (Ctrl+Shift+D): fps, average and worst frame time, long tasks, canvas-store updates and hub events per second, autosaves, JS heap, DOM and media element counts, zoom, node / edge counts, pending ingest, decoded waveforms, and whether a drag is in flight.",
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
      title: "Performance snapshot",
      description: "The last second of the debug sampler as numbers (fps, avgMs, maxMs, slow frames, long tasks, store updates, hub events, saves, heap MB, DOM and media element counts). Zeros until the HUD has been on for a second.",
      params: z.object({}),
      result: z.object({ fps: z.number(), avgMs: z.number(), maxMs: z.number(), slow: z.number(), longTasks: z.number(), longestTaskMs: z.number(), storeUpdates: z.number(), hubEvents: z.number(), saves: z.number(), heapMb: z.number(), domNodes: z.number(), mediaElements: z.number(), running: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () => {
      const s = perf.snapshot;
      return { fps: s.fps, avgMs: Math.round(s.avgMs * 10) / 10, maxMs: Math.round(s.maxMs * 10) / 10, slow: s.slow, longTasks: s.longTasks, longestTaskMs: Math.round(s.longestTaskMs), storeUpdates: s.storeUpdates, hubEvents: s.hubEvents, saves: s.saves, heapMb: Math.round(s.heapMb), domNodes: s.domNodes, mediaElements: s.mediaElements, running: perf.running };
    },
  );
}
